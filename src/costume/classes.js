// Stylized low-poly Adventurer class geometry builders & shared GPU caches (owner: Neon C).
// Four original classes: Warden, Pathfinder, Sage, Mender.
// Props: ceremonial banner pole, brass trail lantern, carved glowing staff-lantern,
// star-atlas book, charms & herbalist satchel; no UNR logos.
// Matches the student avatar's ~1.75 m scale, origin at feet (y = 0), facing -z, and 14 core bones
// plus 4 secondary costume bones (cape, sash/tabard tail, staff/prop, banner pennant).
// Draw calls: 2 (Warden, Mender) or 3 (Pathfinder, Sage with glowing lantern) — always <= 3 walking.

import * as THREE from 'three';
import { SkinnedBuilder, geometryFromTemplate, applyVertexColors } from '../avatar/geo.js';
import { buildCostumeColorMap, hasBannerSelected } from './palettes.js';

// Core humanoid bones (exact indices & bind pose matching src/avatar/index.js)
export const B_ROOT = 0;
export const B_PELVIS = 1;
export const B_SPINE = 2;
export const B_HEAD = 3;
export const B_ARM_LU = 4;
export const B_ARM_LL = 5;
export const B_ARM_RU = 6;
export const B_ARM_RL = 7;
export const B_LEG_LU = 8;
export const B_LEG_LL = 9;
export const B_FOOT_L = 10;
export const B_LEG_RU = 11;
export const B_LEG_RL = 12;
export const B_FOOT_R = 13;

// Secondary costume motion bones
export const B_CAPE = 14;     // child of SPINE at world (0, 1.34, 0.13) — upper cape / shoulder pennant / mantle
export const B_SASH = 15;     // child of PELVIS at world (0, 0.94, 0.13) — rear tabard, sash ribbons, split robe back
export const B_PROP = 16;     // child of SPINE at world (0.225, 0.82, -0.02) — right-hand / back-slung staff-lantern
export const B_PENNANT = 17;  // child of SPINE at world (0.26, 2.03, 0.22) — Warden banner pole cloth

// Shared CPU templates, ref-counted GPU BufferGeometries, and ref-counted materials across 24+ remote avatars
const templateCache = new Map(); // `${cls}|${hairStyle}|${hasBanner}` -> { matteTpl, metalTpl, glowTpl }
const geoCache = new Map();      // fullLookKey -> { matteGeo, metalGeo, glowGeo, refs }

let sharedMatteMat = null;
let sharedMetalMat = null;
let sharedGlowMat = null;
let matRefs = 0;

export function acquireCostumeMaterials() {
  if (!sharedMatteMat) {
    sharedMatteMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.04,
    });
  }
  if (!sharedMetalMat) {
    sharedMetalMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.30,
      metalness: 0.56,
    });
  }
  if (!sharedGlowMat) {
    sharedGlowMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
    });
  }
  matRefs++;
  return { matteMat: sharedMatteMat, metalMat: sharedMetalMat, glowMat: sharedGlowMat };
}

export function releaseCostumeMaterials() {
  matRefs = Math.max(0, matRefs - 1);
  if (matRefs === 0) {
    sharedMatteMat?.dispose();
    sharedMetalMat?.dispose();
    sharedGlowMat?.dispose();
    sharedMatteMat = null;
    sharedMetalMat = null;
    sharedGlowMat = null;
  }
}

export function costumeShapeKey(look) {
  const hasB = hasBannerSelected(look.banner) ? 1 : 0;
  const hasGold = look.trim === 1 ? 1 : 0;
  // Pathfinder's hood conceals bun/curly crown shapes, so normalize slightly while keeping bangs/long/ponytail
  const hs = look.hairStyle || 'short';
  return `${look.cls}|${hs}|${hasB}|${hasGold}`;
}

export function costumeLookKey(look) {
  const hasGold = look.trim === 1 ? 1 : 0;
  return `${look.cls}|${look.colorway}|${look.banner}|${hasGold}|${look.skin}|${look.hair}|${look.hairStyle}`;
}

// ---------- Helper geometry primitives ----------

/**
 * Add a flat tapered ribbon / pennant polygon (front + back thin box segments) for clean low-poly cloth.
 */
function addClothPanel(builder, bone, tag, wTop, wBot, height, depth, pos, rot = null) {
  const geo = new THREE.CylinderGeometry(wTop * 0.5, wBot * 0.5, height, 4, 1);
  // Rotate 45 deg around Y so the 4-sided prism faces -z/+z cleanly as a tapered trapezoidal slab
  geo.rotateY(Math.PI * 0.25);
  const scaleZ = depth / Math.max(0.01, Math.max(wTop, wBot) * 0.707);
  builder.addTransformed(geo, bone, tag, pos, rot, [1.414, 1.0, scaleZ]);
}

/**
 * Add a swallowtail / notched pennant banner hanging downward from top center (tx, ty, tz).
 * When goldTrim is true (look.trim === 1), borders, header finials, heraldic crest & swallowtail tassels
 * are sculpted in gleaming metallic gold via metalB (zero extra draw calls!).
 */
function addPennantCloth(builder, metalB, bone, mainTag, trimTag, tx, ty, tz, width, length, tiltX = 0.06, goldTrim = false) {
  const bodyH = length * 0.68;
  const midY = ty - 0.03 - bodyH * 0.5;
  const midZ = tz + Math.sin(tiltX) * (bodyH * 0.5);
  const tipH = length * 0.34;
  const tipY = ty - 0.03 - bodyH - tipH * 0.42;
  const tipZ = tz + Math.sin(tiltX) * (bodyH + tipH * 0.42);

  // Main banner body & swallowtail twin pointed tips
  builder.addBox(width, bodyH, 0.013, bone, mainTag, [tx, midY, midZ], [tiltX, 0, 0]);
  for (const side of [-1, 1]) {
    const geo = new THREE.ConeGeometry(width * 0.26, tipH, 4);
    geo.rotateX(Math.PI);
    geo.rotateY(Math.PI * 0.25);
    builder.addTransformed(
      geo,
      bone,
      mainTag,
      [tx + side * width * 0.25, tipY, tipZ],
      [tiltX, 0, side * 0.05],
      [1.05, 1.0, 0.16],
    );
  }

  if (!goldTrim) {
    // Standard woven header bar & lower accent stripe
    builder.addBox(width + 0.014, 0.032, 0.018, bone, trimTag, [tx, ty - 0.016, tz], [tiltX, 0, 0]);
    builder.addBox(width * 1.02, 0.026, 0.016, bone, trimTag, [tx, midY - bodyH * 0.34, midZ + 0.002], [tiltX, 0, 0]);
    return;
  }

  // --- UNLOCKED GOLD BANNER TRIM (trim: 1) in gleaming metallic gold! ---
  const m = metalB || builder;
  const railW = Math.max(0.016, width * 0.105);
  // Gleaming metallic gold upper header bar + corner finials
  m.addBox(width + railW * 1.4, 0.038, 0.022, bone, 'bannerGold', [tx, ty - 0.016, tz], [tiltX, 0, 0]);
  for (const side of [-1, 1]) {
    m.addSphere(railW * 0.72, bone, 'bannerGoldBright', [tx + side * (width * 0.5 + railW * 0.5), ty - 0.016, tz], null, 6, 5);
    // Vertical metallic gold border rails running down both edges of the pennant
    m.addBox(railW, bodyH + 0.016, 0.019, bone, 'bannerGold', [tx + side * (width * 0.5 - railW * 0.15), midY, midZ], [tiltX, 0, 0]);
    // Outer metallic gold edging down each swallowtail tip + gleaming gold finial tassel bead at bottom point!
    const tasselY = tipY - tipH * 0.44;
    const tasselZ = tipZ + Math.sin(tiltX) * (tipH * 0.44);
    m.addBox(railW * 0.75, tipH * 0.78, 0.017, bone, 'bannerGold', [tx + side * (width * 0.44), tipY + tipH * 0.08, tipZ], [tiltX, 0, side * 0.24]);
    m.addSphere(railW * 0.72, bone, 'bannerGoldBright', [tx + side * (width * 0.26), tasselY, tasselZ], [0.9, 1.35, 0.9], 6, 5);
  }
  // Double metallic gold lower horizontal border band
  m.addBox(width + railW * 1.2, 0.032, 0.020, bone, 'bannerGold', [tx, midY - bodyH * 0.36, midZ + 0.002], [tiltX, 0, 0]);
  // Central gilded heraldic diamond crest gleaming on both faces of the banner!
  const crestSz = Math.min(0.064, width * 0.26);
  m.addBox(crestSz, crestSz, 0.022, bone, 'bannerGoldBright', [tx, midY + bodyH * 0.04, midZ], [tiltX, 0, Math.PI * 0.25]);
}

// ---------- Shared Head, Face & Hair (matches student avatar proportions) ----------

function addHeadAndFace(matteB, { masked = false } = {}) {
  // Neck & sculpted head (matching src/avatar/index.js exactly)
  matteB.addCylinder(0.056, 0.064, 0.10, B_HEAD, 'skinShade', [0, 1.445, 0], null, null, 8);
  matteB.addSphere(0.136, B_HEAD, 'skin', [0, 1.59, -0.005], [0.96, 1.05, 0.99], 12, 10);
  matteB.addSphere(0.028, B_HEAD, 'skinShade', [-0.132, 1.585, 0.005], [0.55, 1.0, 0.85], 6, 5);
  matteB.addSphere(0.028, B_HEAD, 'skinShade', [0.132, 1.585, 0.005], [0.55, 1.0, 0.85], 6, 5);

  if (!masked) {
    matteB.addSphere(0.018, B_HEAD, 'skinShade', [0, 1.575, -0.138], [0.85, 0.95, 1.0], 6, 5);
    matteB.addBox(0.042, 0.008, 0.008, B_HEAD, 'mouth', [0, 1.535, -0.125]);
  }

  // Expressive eyes & brows (always visible, even above Pathfinder's half-mask!)
  matteB.addSphere(0.016, B_HEAD, 'eye', [-0.048, 1.602, -0.122], [0.85, 1.12, 0.6], 7, 6);
  matteB.addSphere(0.016, B_HEAD, 'eye', [0.048, 1.602, -0.122], [0.85, 1.12, 0.6], 7, 6);
  matteB.addSphere(0.0055, B_HEAD, 'eyeShine', [-0.043, 1.608, -0.131], null, 5, 4);
  matteB.addSphere(0.0055, B_HEAD, 'eyeShine', [0.053, 1.608, -0.131], null, 5, 4);
  matteB.addBox(0.038, 0.010, 0.012, B_HEAD, 'hair', [-0.048, 1.630, -0.124], [0, 0.14, 0.07]);
  matteB.addBox(0.038, 0.010, 0.012, B_HEAD, 'hair', [0.048, 1.630, -0.124], [0, -0.14, -0.07]);
}

function addHairGeometry(matteB, hairStyle, { hatMode = 'open' } = {}) {
  // hatMode: 'open' (circlet/diadem), 'cap' (Mender soft cap), 'hood' (Pathfinder deep hood)
  if (hairStyle === 'none') return;

  if (hatMode === 'hood') {
    // Only visible brow bangs & side locks peeking out from under the hood
    matteB.addCapsule(0.030, 0.085, B_HEAD, 'hair', [-0.025, 1.662, -0.108], [0.24, 0.22, 1.2], [0.9, 1.0, 0.65], 6);
    matteB.addCapsule(0.026, 0.070, B_HEAD, 'hair', [0.045, 1.665, -0.104], [0.20, -0.25, -1.1], [0.85, 1.0, 0.65], 6);
    if (hairStyle === 'long' || hairStyle === 'curly') {
      matteB.addCapsule(0.028, 0.11, B_HEAD, 'hairShade', [-0.112, 1.545, -0.058], [0.08, 0, -0.08], [0.8, 1.0, 0.8], 6);
      matteB.addCapsule(0.028, 0.11, B_HEAD, 'hairShade', [0.112, 1.545, -0.058], [0.08, 0, 0.08], [0.8, 1.0, 0.8], 6);
    }
    return;
  }

  const hasCap = hatMode === 'cap';
  if (!hasCap) {
    matteB.addSphere(0.144, B_HEAD, 'hair', [0, 1.615, 0.014], [1.0, 1.0, 1.02], 11, 8);
  } else {
    matteB.addSphere(0.140, B_HEAD, 'hair', [0, 1.588, 0.022], [1.0, 0.74, 0.98], 10, 6);
  }

  if (hairStyle === 'short') {
    if (!hasCap) {
      matteB.addCapsule(0.038, 0.10, B_HEAD, 'hair', [-0.015, 1.685, -0.095], [0.22, 0.18, Math.PI * 0.45], [0.9, 1.0, 0.72], 7);
      matteB.addSphere(0.055, B_HEAD, 'hair', [0.045, 1.70, -0.055], [1.1, 0.85, 1.0], 7, 6);
    }
    matteB.addBox(0.024, 0.065, 0.042, B_HEAD, 'hairShade', [-0.126, 1.59, -0.025]);
    matteB.addBox(0.024, 0.065, 0.042, B_HEAD, 'hairShade', [0.126, 1.59, -0.025]);
  } else if (hairStyle === 'long') {
    matteB.addCapsule(0.048, 0.19, B_HEAD, 'hair', [-0.118, 1.495, 0.025], [0.06, 0, -0.08], [0.85, 1.0, 1.15], 7);
    matteB.addCapsule(0.048, 0.19, B_HEAD, 'hair', [0.118, 1.495, 0.025], [0.06, 0, 0.08], [0.85, 1.0, 1.15], 7);
    matteB.addCapsule(0.095, 0.17, B_HEAD, 'hairShade', [0, 1.495, 0.092], [0.14, 0, 0], [1.18, 1.0, 0.58], 8);
    if (!hasCap) {
      matteB.addCapsule(0.034, 0.09, B_HEAD, 'hair', [-0.04, 1.675, -0.095], [0.2, 0.3, 1.1], null, 6);
    }
  } else if (hairStyle === 'bun') {
    if (!hasCap) {
      matteB.addSphere(0.072, B_HEAD, 'hair', [0, 1.755, 0.065], [1.0, 0.92, 1.0], 8, 7);
      matteB.addCylinder(0.044, 0.044, 0.018, B_HEAD, 'trim', [0, 1.715, 0.048], [0.35, 0, 0], null, 8);
    } else {
      matteB.addSphere(0.056, B_HEAD, 'hair', [0, 1.545, 0.145], [1.0, 0.95, 1.0], 7, 6);
    }
  } else if (hairStyle === 'curly') {
    const puffs = hasCap
      ? [
          [-0.128, 1.57, 0.01, 0.048],
          [0.128, 1.57, 0.01, 0.048],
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
      matteB.addSphere(pr, B_HEAD, 'hair', [px, py, pz], null, 7, 6);
    }
  } else if (hairStyle === 'ponytail') {
    matteB.addSphere(0.034, B_HEAD, 'trim', [0, 1.60, 0.135], [1.0, 0.85, 0.85], 7, 6);
    matteB.addTube([0, 1.59, 0.14], [0, 1.43, 0.215], 0.028, 0.046, B_HEAD, 'hair', 8);
    matteB.addSphere(0.028, B_HEAD, 'hair', [0, 1.42, 0.218], null, 7, 6);
  }
}

// ============================================================================
// CLASS 1: WARDEN — Heavy layered plate armour, broad pauldrons, banner tabard,
// ceremonial banner pole with blunt orb/ring finial.
// ============================================================================
function buildWarden(matteB, metalB, _glowB, hairStyle, hasBanner, hasGoldTrim) {
  addHeadAndFace(matteB, { masked: false });
  addHairGeometry(matteB, hairStyle, { hatMode: 'open' });

  // Open-faced crested brow circlet & temple guards (metallic, leaves face & hairStyle visible)
  metalB.addCylinder(0.147, 0.149, 0.034, B_HEAD, 'metal', [0, 1.655, 0.0], [0.06, 0, 0], [1.01, 1.0, 1.03], 12);
  metalB.addCylinder(0.151, 0.151, 0.012, B_HEAD, 'trim', [0, 1.668, 0.0], [0.06, 0, 0], [1.02, 1.0, 1.04], 12);
  // Central brow shield crest
  metalB.addBox(0.052, 0.062, 0.022, B_HEAD, 'trim', [0, 1.676, -0.144], [-0.12, 0, 0]);
  metalB.addBox(0.034, 0.046, 0.026, B_HEAD, 'metalBright', [0, 1.674, -0.148], [-0.12, 0, 0]);
  // Swept winglet guards at temples
  for (const side of [-1, 1]) {
    metalB.addBox(0.022, 0.064, 0.056, B_HEAD, 'metal', [side * 0.146, 1.635, -0.02], [0.22, side * 0.12, side * 0.18]);
    metalB.addBox(0.014, 0.046, 0.070, B_HEAD, 'trim', [side * 0.156, 1.668, 0.025], [0.42, side * 0.18, side * 0.22]);
  }

  // --- PELVIS & PADDED GAMBESON WAIST ---
  matteB.addCapsule(0.155, 0.13, B_PELVIS, 'primary', [0, 0.89, 0], [0, 0, Math.PI * 0.5], [0.92, 1.0, 0.80], 8);
  // Heavy plated leather war-belt (ceremonial guard belt)
  matteB.addCylinder(0.194, 0.190, 0.072, B_PELVIS, 'leather', [0, 0.948, 0], null, [1.04, 1.0, 0.74], 10);
  metalB.addBox(0.088, 0.084, 0.036, B_PELVIS, 'trim', [0, 0.948, -0.146]);
  metalB.addBox(0.054, 0.052, 0.042, B_PELVIS, 'metalDark', [0, 0.948, -0.148]);
  // Side belt plate studs
  for (const side of [-1, 1]) {
    metalB.addBox(0.042, 0.066, 0.085, B_PELVIS, 'metal', [side * 0.196, 0.948, 0]);
  }

  // --- TORSO: SCULPTED LAYERED CUIRASS & BACKPLATE ---
  // Under-tunic padded base
  matteB.addCylinder(0.215, 0.178, 0.42, B_SPINE, 'primary', [0, 1.17, 0], null, [1.02, 1.0, 0.70], 10);
  // Heavy upper steel breastplate & backplate (broad imposing chest V-shape)
  metalB.addCylinder(0.236, 0.188, 0.30, B_SPINE, 'metal', [0, 1.245, 0], null, [1.05, 1.0, 0.74], 10);
  // Beveled chest ridge & upper collar plate
  metalB.addBox(0.25, 0.15, 0.062, B_SPINE, 'metalBright', [0, 1.28, -0.142], [-0.10, 0, 0]);
  metalB.addBox(0.26, 0.026, 0.070, B_SPINE, 'trim', [0, 1.352, -0.132], [-0.08, 0, 0]);
  // Layered abdominal steel faulds (overlapping horizontal bands)
  metalB.addCylinder(0.192, 0.186, 0.056, B_SPINE, 'metalDark', [0, 1.068, 0], null, [1.04, 1.0, 0.73], 10);
  metalB.addCylinder(0.186, 0.182, 0.052, B_SPINE, 'metal', [0, 1.012, 0], null, [1.03, 1.0, 0.72], 10);
  // Sculpted backplate spine ridge & shoulder yoke (super crisp from 6m behind!)
  metalB.addBox(0.27, 0.18, 0.060, B_SPINE, 'metal', [0, 1.27, 0.136], [0.08, 0, 0]);
  metalB.addBox(0.068, 0.24, 0.044, B_SPINE, 'metalDark', [0, 1.23, 0.162]);
  metalB.addBox(0.28, 0.028, 0.068, B_SPINE, 'trim', [0, 1.358, 0.128], [0.08, 0, 0]);
  // High armored gorget collar protecting the neck
  metalB.addCylinder(0.124, 0.144, 0.076, B_SPINE, 'metalDark', [0, 1.402, 0.008], null, [1.08, 1.0, 0.94], 10);
  metalB.addCylinder(0.128, 0.128, 0.018, B_SPINE, 'trim', [0, 1.438, 0.008], null, [1.08, 1.0, 0.94], 10);

  // --- HERALDIC TABARD (IN BANNER COLOR) FRONT & BACK ---
  const tabTrimTag = hasBanner && hasGoldTrim ? 'bannerGold' : 'trim';
  const tabCrestTag = hasBanner && hasGoldTrim ? 'bannerGoldBright' : 'trim';
  // Front chest tabard drape + lower hanging apron
  matteB.addBox(0.165, 0.24, 0.022, B_SPINE, 'banner', [0, 1.15, -0.165], [-0.04, 0, 0]);
  metalB.addBox(0.175, 0.022, 0.026, B_SPINE, tabTrimTag, [0, 1.26, -0.167], [-0.04, 0, 0]);
  // Front lower tabard flap (pelvis-bound so it sits clean during walk/sit/horse)
  addClothPanel(matteB, B_PELVIS, 'banner', 0.16, 0.20, 0.34, 0.022, [0, 0.74, -0.155], [-0.08, 0, 0]);
  if (hasBanner && hasGoldTrim) {
    metalB.addBox(0.214, 0.032, 0.028, B_PELVIS, 'bannerGold', [0, 0.58, -0.168], [-0.08, 0, 0]);
    for (const side of [-1, 1]) {
      metalB.addBox(0.018, 0.24, 0.026, B_SPINE, 'bannerGold', [side * 0.082, 1.15, -0.165], [-0.04, 0, 0]);
      metalB.addBox(0.018, 0.34, 0.026, B_PELVIS, 'bannerGold', [side * 0.090, 0.74, -0.155], [-0.08, 0, -side * 0.06]);
    }
  } else {
    matteB.addBox(0.20, 0.028, 0.026, B_PELVIS, 'trim', [0, 0.58, -0.168], [-0.08, 0, 0]);
  }
  // Back tabard upper drape (visible right below harness) + animated lower rear tabard tail on B_SASH!
  matteB.addBox(0.18, 0.25, 0.024, B_SPINE, 'banner', [0, 1.11, 0.164], [0.04, 0, 0]);
  addClothPanel(matteB, B_SASH, 'banner', 0.19, 0.25, 0.48, 0.024, [0, 0.74, 0.164], [0.08, 0, 0]);
  if (hasBanner && hasGoldTrim) {
    metalB.addBox(0.264, 0.038, 0.030, B_SASH, 'bannerGold', [0, 0.515, 0.184], [0.08, 0, 0]);
    for (const side of [-1, 1]) {
      metalB.addBox(0.020, 0.48, 0.028, B_SASH, 'bannerGold', [side * 0.112, 0.74, 0.164], [0.08, 0, side * 0.06]);
    }
  } else {
    matteB.addBox(0.25, 0.032, 0.028, B_SASH, 'trim', [0, 0.515, 0.184], [0.08, 0, 0]);
  }
  // Center banner emblem diamond (pure geometric heraldry, no logos)
  metalB.addBox(0.056, 0.056, 0.016, B_SASH, tabCrestTag, [0, 0.74, 0.178], [0.08, 0, Math.PI * 0.25]);
  metalB.addBox(0.052, 0.052, 0.016, B_SPINE, tabCrestTag, [0, 1.17, -0.175], [-0.04, 0, Math.PI * 0.25]);

  // --- HEAVY LAYERED PAULDRONS & GAUNTLETED ARMS ---
  for (const side of [-1, 1]) {
    const sx = side * 0.225;
    const bU = side < 0 ? B_ARM_LU : B_ARM_RU;
    const bL = side < 0 ? B_ARM_LL : B_ARM_RL;

    // 3-tier sculpted curved pauldrons (huge unmistakable silhouette from behind!)
    // Outer upper main dome
    metalB.addSphere(0.118, bU, 'metal', [side * 0.275, 1.375, 0.0], [1.12, 0.78, 1.08], 10, 8);
    // Raised gold ridge flange along top edge of pauldron
    metalB.addBox(0.15, 0.028, 0.175, bU, 'trim', [side * 0.275, 1.435, 0.0], [0, 0, -side * 0.28]);
    // Mid overlapping lame plate
    metalB.addCylinder(0.098, 0.108, 0.072, bU, 'metalDark', [side * 0.268, 1.298, 0.0], [0, 0, side * 0.16], [1.05, 1.0, 1.02], 9);
    // Lower flared rim plate
    metalB.addCylinder(0.090, 0.098, 0.052, bU, 'metal', [side * 0.256, 1.242, 0.0], [0, 0, side * 0.12], [1.0, 1.0, 0.98], 9);
    metalB.addCylinder(0.097, 0.099, 0.014, bU, 'trim', [side * 0.254, 1.218, 0.0], [0, 0, side * 0.12], [1.0, 1.0, 0.98], 9);

    // Padded sleeve upper arm
    matteB.addCylinder(0.062, 0.056, 0.24, bU, 'primary', [sx, 1.20, 0], null, null, 8);
    // Armored elbow couter (cuff)
    metalB.addSphere(0.062, bL, 'metalDark', [sx, 1.08, 0.008], [1.0, 0.95, 1.08], 8, 7);
    // Heavy plated vambrace & flared gauntlet cuff
    metalB.addCylinder(0.064, 0.054, 0.21, bL, 'metal', [sx, 0.97, 0], null, null, 8);
    metalB.addCylinder(0.066, 0.062, 0.024, bL, 'trim', [sx, 1.055, 0], null, null, 8);
    // Armored mitten-gauntlet hand
    metalB.addCapsule(0.044, 0.048, bL, 'metalDark', [sx, 0.818, -0.006], null, [0.94, 1.0, 1.08], 7);
  }

  // --- ARMORED TASSETS, PADDED LEGS & HEAVY PLATE GREAVES ---
  for (const side of [-1, 1]) {
    const lx = side * 0.105;
    const bU = side < 0 ? B_LEG_LU : B_LEG_RU;
    const bL = side < 0 ? B_LEG_LL : B_LEG_RL;
    const bF = side < 0 ? B_FOOT_L : B_FOOT_R;

    // Hip tasset armored side plates (move cleanly with thighs!)
    metalB.addBox(0.068, 0.21, 0.195, bU, 'metal', [side * 0.196, 0.81, 0.0], [0, 0, side * 0.14]);
    metalB.addBox(0.072, 0.024, 0.200, bU, 'trim', [side * 0.208, 0.71, 0.0], [0, 0, side * 0.14]);
    metalB.addBox(0.064, 0.062, 0.185, bU, 'metalDark', [side * 0.184, 0.89, 0.0], [0, 0, side * 0.10]);

    // Padded thigh + cuisse front plate
    matteB.addSphere(0.082, bU, 'primary', [lx, 0.86, 0], null, 8, 7);
    matteB.addCylinder(0.082, 0.072, 0.40, bU, 'primary', [lx, 0.67, 0], null, null, 9);
    metalB.addBox(0.112, 0.26, 0.052, bU, 'metal', [lx, 0.67, -0.056]);

    // Armored knee poleyn (prominent hexagonal knee guard)
    metalB.addSphere(0.078, bL, 'metalBright', [lx, 0.475, -0.022], [0.96, 1.08, 1.08], 8, 7);
    metalB.addBox(0.125, 0.028, 0.095, bL, 'trim', [lx, 0.475, -0.025]);

    // Heavy plate greaves
    metalB.addCylinder(0.074, 0.064, 0.35, bL, 'metal', [lx, 0.295, 0], null, null, 9);
    metalB.addCylinder(0.078, 0.076, 0.028, bL, 'trim', [lx, 0.415, 0], null, null, 9);
    matteB.addCylinder(0.066, 0.064, 0.055, bL, 'leather', [lx, 0.125, 0], null, null, 8);

    // Armored sabaton boots (solid flat sole on y = 0)
    metalB.addBox(0.122, 0.072, 0.232, bF, 'metalDark', [lx, 0.060, -0.038]);
    metalB.addSphere(0.062, bF, 'metal', [lx, 0.058, -0.140], [1.0, 0.62, 1.0], 7, 5);
    matteB.addBox(0.128, 0.026, 0.246, bF, 'leatherDark', [lx, 0.013, -0.044]);
  }

  // --- CEREMONIAL BANNER POLE ON BACK HARNESS (BLUNT ORNAMENTAL FINIAL) ---
  // Diagonal harness strap holding the pole securely across the backplate
  matteB.addBox(0.042, 0.46, 0.028, B_SPINE, 'leather', [0.02, 1.22, 0.184], [0, 0, -0.44]);
  metalB.addBox(0.062, 0.044, 0.042, B_SPINE, 'trim', [0.04, 1.24, 0.194], [0, 0, -0.44]);

  // Wooden banner pole shaft rising diagonally from lower-left back up past right shoulder
  const poleBot = [-0.20, 0.86, 0.205];
  const poleTop = [0.26, 2.09, 0.205];
  matteB.addTube(poleBot, poleTop, 0.018, 0.020, B_SPINE, 'wood', 8);
  // Blunt rounded brass butt cap & decorative collars
  metalB.addSphere(0.026, B_SPINE, 'trim', poleBot, null, 7, 6);
  metalB.addCylinder(0.026, 0.026, 0.048, B_SPINE, 'trim', [0.22, 1.98, 0.205], [0, 0, -0.35], null, 8);
  // Blunt ceremonial finial: gilded ring + warm orb
  const ringGeo = new THREE.TorusGeometry(0.055, 0.013, 7, 14);
  metalB.addTransformed(ringGeo, B_SPINE, 'trim', [0.28, 2.155, 0.205], [0, 0, -0.25]);
  metalB.addSphere(0.032, B_SPINE, 'metalBright', [0.28, 2.155, 0.205], null, 8, 6);

  // Horizontal crossbar at top of pole (y = 2.03)
  matteB.addTube([0.08, 2.03, 0.22], [0.44, 2.03, 0.22], 0.012, 0.012, B_SPINE, 'wood', 7);
  metalB.addSphere(0.022, B_SPINE, 'trim', [0.08, 2.03, 0.22], null, 6, 5);
  metalB.addSphere(0.022, B_SPINE, 'trim', [0.44, 2.03, 0.22], null, 6, 5);

  // Flowing pennant hanging from the crossbar (skinned to B_PENNANT at (0.26, 2.03, 0.22)). Always drawn: without a
  // banner it is a plain cloth in the class colour, because a bare pole with a crossbar reads as a sword on the back
  // (lead fix after the M2 review; the brief forbids anything weapon-like).
  addPennantCloth(matteB, metalB, B_PENNANT, hasBanner ? 'banner' : 'primary', 'trim', 0.26, 2.02, 0.225, 0.27, 0.56, 0.06, hasGoldTrim);
}

// ============================================================================
// CLASS 2: PATHFINDER — Light fitted leathers, deep sculpted hood & half-mask,
// short flowing cape, brass glowing trail lantern on belt, rolled map.
// ============================================================================
function buildPathfinder(matteB, metalB, glowB, hairStyle, hasBanner, hasGoldTrim) {
  addHeadAndFace(matteB, { masked: true });
  addHairGeometry(matteB, hairStyle, { hatMode: 'hood' });

  // --- HALF-MASK (SNUG CLOTH FACE WRAP OVER NOSE & MOUTH, LEAVING EYES COMPLETELY CLEAR!) ---
  matteB.addSphere(0.138, B_HEAD, 'primaryDark', [0, 1.535, -0.022], [1.00, 0.44, 1.05], 11, 7);
  matteB.addCylinder(0.136, 0.124, 0.058, B_HEAD, 'primary', [0, 1.522, -0.016], [0.08, 0, 0], [1.00, 1.0, 1.03], 11);
  // Crisp folded trim ridge right across the bridge of the nose (y = 1.565, comfortably below eyes at 1.602!)
  matteB.addBox(0.136, 0.012, 0.034, B_HEAD, 'trim', [0, 1.564, -0.134], [0.06, 0, 0]);

  // --- DEEP SCULPTED OPEN-FRONT SCOUT HOOD ---
  // Back & crown hood dome positioned cleanly behind the face plane so eyes/brows/skin/bangs show vividly!
  matteB.addSphere(0.164, B_HEAD, 'primary', [0, 1.622, 0.052], [1.05, 1.04, 0.90], 11, 8);
  // Overhanging upper hood canopy shading the forehead ABOVE the brows (y = 1.68..1.76)
  matteB.addSphere(0.156, B_HEAD, 'primary', [0, 1.695, -0.025], [1.04, 0.56, 0.96], 10, 7);
  // Sculpted side hood cowls framing left & right cheeks (open squarely in front of the eyes!)
  for (const side of [-1, 1]) {
    matteB.addBox(0.044, 0.195, 0.155, B_HEAD, 'primaryDark', [side * 0.145, 1.595, -0.028], [0.06, -side * 0.18, side * 0.08]);
    matteB.addBox(0.016, 0.185, 0.024, B_HEAD, 'trim', [side * 0.152, 1.598, -0.104], [0.06, -side * 0.18, side * 0.08]);
  }
  // Curved arched brow rim with gold trim framing the forehead above the eyes
  const browGeo = new THREE.TorusGeometry(0.152, 0.022, 6, 12, Math.PI * 0.88);
  matteB.addTransformed(browGeo, B_HEAD, 'primaryDark', [0, 1.605, -0.102], [-0.22, 0, Math.PI * 0.06], [1.04, 1.06, 0.95]);
  const trimGeo = new THREE.TorusGeometry(0.158, 0.009, 5, 12, Math.PI * 0.88);
  matteB.addTransformed(trimGeo, B_HEAD, 'trim', [0, 1.608, -0.118], [-0.22, 0, Math.PI * 0.06], [1.04, 1.06, 0.90]);
  // Characteristic tapered pointed hood tail sweeping BACKWARD (+rotX tilts cone apex +Y toward +Z!)
  const tailGeo = new THREE.ConeGeometry(0.108, 0.28, 8);
  matteB.addTransformed(tailGeo, B_HEAD, 'primary', [0, 1.615, 0.225], [1.42, 0, 0], [1.02, 1.0, 0.86]);

  // Draped folded cowl scarf around neck & shoulders
  matteB.addCylinder(0.155, 0.215, 0.115, B_SPINE, 'primaryDark', [0, 1.402, 0.010], null, [1.08, 1.0, 0.86], 10);
  matteB.addCylinder(0.218, 0.222, 0.024, B_SPINE, 'trim', [0, 1.352, 0.010], null, [1.08, 1.0, 0.86], 10);

  // --- PELVIS, UTILITY BELT & POUCHES ---
  matteB.addCapsule(0.145, 0.12, B_PELVIS, 'secondary', [0, 0.89, 0], [0, 0, Math.PI * 0.5], [0.89, 1.0, 0.78], 8);
  // Multi-strap ranger utility belt
  matteB.addCylinder(0.184, 0.180, 0.068, B_PELVIS, 'leatherDark', [0, 0.946, 0], null, [1.02, 1.0, 0.73], 10);
  metalB.addBox(0.066, 0.068, 0.028, B_PELVIS, 'metal', [0, 0.946, -0.136]);
  // Trail pouch on front-left hip
  matteB.addBox(0.068, 0.082, 0.058, B_PELVIS, 'leather', [-0.145, 0.895, -0.105], [0, 0.45, 0]);
  // Rolled parchment trail map neatly strapped at left hip (balances the brass trail lantern on right hip; zero cape clipping!)
  matteB.addCylinder(0.034, 0.034, 0.24, B_PELVIS, 'cloth', [-0.205, 0.865, 0.02], [0.38, 0.12, 0.14], null, 8);
  matteB.addCylinder(0.039, 0.039, 0.022, B_PELVIS, 'leatherDark', [-0.198, 0.915, -0.002], [0.38, 0.12, 0.14], null, 8);
  matteB.addCylinder(0.039, 0.039, 0.022, B_PELVIS, 'leatherDark', [-0.212, 0.815, 0.042], [0.38, 0.12, 0.14], null, 8);
  metalB.addBox(0.022, 0.024, 0.024, B_PELVIS, 'metal', [-0.228, 0.895, 0.01]);

  // --- GLOWING BRASS TRAIL LANTERN HANGING FROM RIGHT BELT ---
  const lx0 = 0.225, ly0 = 0.825, lz0 = -0.015;
  // Brass hanging hook & ring at belt
  metalB.addCylinder(0.010, 0.010, 0.065, B_PELVIS, 'metal', [lx0, ly0 + 0.095, lz0], [0, 0, -0.25], null, 6);
  // Lantern domed brass top cap & base plate
  metalB.addCylinder(0.026, 0.056, 0.042, B_PELVIS, 'metal', [lx0, ly0 + 0.052, lz0], null, null, 8);
  metalB.addCylinder(0.052, 0.046, 0.024, B_PELVIS, 'metalDark', [lx0, ly0 - 0.064, lz0], null, null, 8);
  // 4 corner brass guard rods
  for (const [ox, oz] of [[-0.040, -0.040], [0.040, -0.040], [-0.040, 0.040], [0.040, 0.040]]) {
    metalB.addCylinder(0.006, 0.006, 0.10, B_PELVIS, 'metalDark', [lx0 + ox, ly0 - 0.006, lz0 + oz], null, null, 5);
  }
  // Warm luminous amber lantern glass core (in glowB -> self-lit!)
  glowB.addCylinder(0.036, 0.032, 0.088, B_PELVIS, 'glow', [lx0, ly0 - 0.006, lz0], null, null, 8);
  glowB.addSphere(0.026, B_PELVIS, 'glowCore', [lx0, ly0 - 0.006, lz0], null, 7, 6);

  // --- TORSO: FITTED LAYERED LEATHER JERKIN ---
  matteB.addCylinder(0.204, 0.168, 0.41, B_SPINE, 'leather', [0, 1.17, 0], null, [1.0, 1.0, 0.68], 10);
  // Sculpted leather chest vest overlap panels
  matteB.addBox(0.195, 0.25, 0.042, B_SPINE, 'leatherLight', [0, 1.18, -0.118], [-0.05, 0, 0]);
  // Diagonal scout bandolier strap (pure utility pouch strap, NO scabbard/quiver!)
  matteB.addBox(0.046, 0.44, 0.022, B_SPINE, 'leatherDark', [0, 1.18, -0.138], [0, 0, 0.56]);
  matteB.addBox(0.046, 0.44, 0.022, B_SPINE, 'leatherDark', [0, 1.18, 0.132], [0, 0, -0.56]);
  metalB.addBox(0.056, 0.044, 0.028, B_SPINE, 'metal', [-0.05, 1.24, -0.144], [0, 0, 0.56]);
  // Split leather coat-tail tabs over front thighs
  addClothPanel(matteB, B_PELVIS, 'leather', 0.13, 0.16, 0.20, 0.018, [-0.085, 0.81, -0.136], [-0.08, 0, 0.08]);
  addClothPanel(matteB, B_PELVIS, 'leather', 0.13, 0.16, 0.20, 0.018, [0.085, 0.81, -0.136], [-0.08, 0, -0.08]);

  // --- SHORT ASYMMETRICAL FLOWING CAPE (ON B_CAPE FOR WIND & MOTION!) ---
  // Main flowing cape body draped from upper shoulders to mid-thigh
  addClothPanel(matteB, B_CAPE, 'primary', 0.34, 0.48, 0.62, 0.024, [0, 1.03, 0.185], [0.14, 0, 0]);
  // Asymmetric layered upper shoulder-wing capelet sweeping left-to-right
  addClothPanel(matteB, B_CAPE, 'primaryDark', 0.36, 0.30, 0.24, 0.028, [-0.03, 1.24, 0.175], [0.18, 0, 0.12]);
  // Stitched golden trim hem along bottom edge of cape (super legible from 6m behind!)
  matteB.addBox(0.47, 0.030, 0.028, B_CAPE, 'trim', [0, 0.735, 0.228], [0.14, 0, 0]);
  // Brass cloak clasp brooch on left shoulder
  metalB.addSphere(0.030, B_SPINE, 'metal', [-0.155, 1.355, -0.095], [1.0, 1.0, 0.55], 7, 6);

  // Small swallowtail banner pennant pinned to left-back cape clasp (omitted if NO_BANNER)
  if (hasBanner) {
    addPennantCloth(matteB, metalB, B_CAPE, 'banner', 'trim', -0.16, 1.33, 0.195, 0.15, 0.44, 0.18, hasGoldTrim);
  }

  // --- ARMS (ASYMMETRICAL LEATHER SHOULDER GUARD + LEATHER BRACERS) ---
  // Single layered leather scout pauldron on left shoulder for crisp asymmetrical silhouette
  matteB.addSphere(0.096, B_ARM_LU, 'leatherLight', [-0.255, 1.355, 0], [1.1, 0.78, 1.06], 9, 7);
  matteB.addCylinder(0.082, 0.092, 0.068, B_ARM_LU, 'leatherDark', [-0.248, 1.288, 0], [0, 0, -0.16], null, 8);
  metalB.addBox(0.022, 0.022, 0.088, B_ARM_LU, 'metal', [-0.308, 1.33, 0], [0, 0, 0.2]);

  for (const side of [-1, 1]) {
    const sx = side * 0.225;
    const bU = side < 0 ? B_ARM_LU : B_ARM_RU;
    const bL = side < 0 ? B_ARM_LL : B_ARM_RL;

    matteB.addSphere(0.058, bU, 'secondary', [sx, 1.335, 0], null, 8, 7);
    matteB.addCylinder(0.056, 0.050, 0.26, bU, 'secondary', [sx, 1.21, 0], null, null, 8);
    matteB.addSphere(0.052, bL, 'leather', [sx, 1.08, 0], null, 8, 7);
    // Fitted leather archery/scout bracer (pure wrist-guard) with brass buckle
    matteB.addCylinder(0.056, 0.048, 0.21, bL, 'leather', [sx, 0.97, 0], null, null, 8);
    matteB.addCylinder(0.059, 0.058, 0.024, bL, 'leatherDark', [sx, 1.055, 0], null, null, 8);
    metalB.addBox(0.018, 0.026, 0.026, bL, 'metal', [sx + side * 0.052, 0.98, 0]);
    // Dark fingerless riding gloves + skin tips
    matteB.addCapsule(0.039, 0.042, bL, 'leatherDark', [sx, 0.818, -0.006], null, [0.90, 1.0, 1.06], 7);
  }

  // --- LEGS & TALL CUFFED RIDING BOOTS ---
  for (const side of [-1, 1]) {
    const lx = side * 0.105;
    const bU = side < 0 ? B_LEG_LU : B_LEG_RU;
    const bL = side < 0 ? B_LEG_LL : B_LEG_RL;
    const bF = side < 0 ? B_FOOT_L : B_FOOT_R;

    matteB.addSphere(0.076, bU, 'secondary', [lx, 0.86, 0], null, 8, 7);
    matteB.addCylinder(0.076, 0.064, 0.40, bU, 'secondary', [lx, 0.67, 0], null, null, 9);
    // Leather thigh strap on left leg
    if (side < 0) {
      matteB.addCylinder(0.072, 0.070, 0.032, bU, 'leatherDark', [lx, 0.65, 0], null, null, 9);
      metalB.addBox(0.020, 0.024, 0.026, bU, 'metal', [lx - 0.070, 0.65, 0]);
    }
    matteB.addSphere(0.065, bL, 'secondary', [lx, 0.47, 0], null, 8, 7);
    // Tall folded-cuff leather riding boot
    matteB.addCylinder(0.075, 0.066, 0.082, bL, 'leatherLight', [lx, 0.415, 0], null, null, 9);
    matteB.addCylinder(0.064, 0.058, 0.27, bL, 'leather', [lx, 0.245, 0], null, null, 9);
    metalB.addBox(0.018, 0.024, 0.026, bL, 'metal', [lx + side * 0.066, 0.36, 0]);
    // Clean riding boot foot
    matteB.addBox(0.112, 0.064, 0.222, bF, 'leather', [lx, 0.058, -0.038]);
    matteB.addSphere(0.056, bF, 'leather', [lx, 0.054, -0.136], [1.0, 0.58, 0.96], 7, 5);
    matteB.addBox(0.118, 0.024, 0.236, bF, 'leatherDark', [lx, 0.012, -0.044]);
  }
}

// ============================================================================
// CLASS 3: SAGE — Long flowing scholar robe, tall flaring gilded collar,
// wide bell sleeves, bound star-atlas book at hip, carved glowing staff-lantern.
// ============================================================================
function buildSage(matteB, metalB, glowB, hairStyle, hasBanner, hasGoldTrim) {
  addHeadAndFace(matteB, { masked: false });
  addHairGeometry(matteB, hairStyle, { hatMode: 'open' });

  // Delicate celestial scholar circlet & star-pin (leaves hairStyle completely visible)
  metalB.addCylinder(0.143, 0.143, 0.014, B_HEAD, 'metal', [0, 1.652, 0], [0.05, 0, 0], [1.0, 1.0, 1.02], 12);
  metalB.addBox(0.032, 0.032, 0.016, B_HEAD, 'metalBright', [0, 1.662, -0.143], [0, 0, Math.PI * 0.25]);
  glowB.addSphere(0.012, B_HEAD, 'glowCore', [0, 1.662, -0.150], null, 6, 5);

  // --- TALL FLARING SCULPTED COLLAR & SHOULDER MANTLE (SOLID BEVELED ARCH, ZERO BACKFACE BUGS!) ---
  // 7 solid overlapping flared collar plates wrapping cleanly around the back (+z) & sides of the neck, open at front!
  const collarSteps = 7;
  for (let i = 0; i < collarSteps; i++) {
    const frac = i / (collarSteps - 1); // 0..1
    const ang = -Math.PI * 0.60 + frac * Math.PI * 1.20; // centered around back (+z = 0 rad)
    const r = 0.185;
    const cx = Math.sin(ang) * r * 1.06;
    const cz = Math.cos(ang) * r * 0.92 + 0.020;
    const panelH = 0.22 - Math.abs(frac - 0.5) * 0.08; // tallest proudly behind head, tapering toward lapels!
    // Tilt each plate smoothly outward from the neck like a regal flaring scholar collar
    const mat = new THREE.Matrix4();
    const qY = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang);
    const qTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.30);
    qY.multiply(qTilt);
    mat.compose(new THREE.Vector3(cx, 1.38 + panelH * 0.5, cz), qY, new THREE.Vector3(1, 1, 1));
    matteB.add(new THREE.BoxGeometry(0.115, panelH, 0.028), B_SPINE, 'primary', mat, true);

    // Bright gold outer rim cap along the top edge of every collar plate!
    const topPos = new THREE.Vector3(0, panelH * 0.5 + 0.010, 0.004).applyQuaternion(qY).add(new THREE.Vector3(cx, 1.38 + panelH * 0.5, cz));
    const rimMat = new THREE.Matrix4().compose(topPos, qY, new THREE.Vector3(1, 1, 1));
    metalB.add(new THREE.BoxGeometry(0.120, 0.022, 0.034), B_SPINE, 'metal', rimMat, true);

    // Inner ivory lining pad facing the neck
    const inPos = new THREE.Vector3(0, -0.005, -0.014).applyQuaternion(qY).add(new THREE.Vector3(cx, 1.38 + panelH * 0.5, cz));
    const inMat = new THREE.Matrix4().compose(inPos, qY, new THREE.Vector3(1, 1, 1));
    matteB.add(new THREE.BoxGeometry(0.105, panelH * 0.90, 0.010), B_SPINE, 'secondary', inMat, true);
  }

  // Draped scholar mantle across upper chest & back
  matteB.addCylinder(0.185, 0.255, 0.16, B_SPINE, 'primaryDark', [0, 1.33, 0.005], null, [1.06, 1.0, 0.76], 10);
  metalB.addCylinder(0.256, 0.260, 0.022, B_SPINE, 'metal', [0, 1.258, 0.005], null, [1.06, 1.0, 0.76], 10);

  // --- TORSO & ORNATE STOLE ---
  matteB.addCylinder(0.195, 0.168, 0.41, B_SPINE, 'primary', [0, 1.16, 0], null, [1.0, 1.0, 0.70], 10);
  // Inner ivory crossover robe panel
  matteB.addBox(0.11, 0.34, 0.032, B_SPINE, 'secondary', [0, 1.17, -0.118]);
  // Twin celestial stole strips down front chest
  for (const side of [-1, 1]) {
    matteB.addBox(0.056, 0.36, 0.026, B_SPINE, 'trim', [side * 0.072, 1.16, -0.128], [0, 0, -side * 0.05]);
    metalB.addBox(0.062, 0.018, 0.028, B_SPINE, 'metal', [side * 0.072, 1.02, -0.130]);
  }
  // Draped rear mantle ribbon on B_CAPE
  addClothPanel(matteB, B_CAPE, 'trim', 0.22, 0.28, 0.40, 0.020, [0, 1.12, 0.165], [0.10, 0, 0]);
  metalB.addBox(0.28, 0.024, 0.024, B_CAPE, 'metal', [0, 0.935, 0.185], [0.10, 0, 0]);

  // --- PELVIS, WAIST SASH & BOUND STAR-ATLAS BOOK ---
  matteB.addCapsule(0.155, 0.12, B_PELVIS, 'primary', [0, 0.89, 0], [0, 0, Math.PI * 0.5], [0.95, 1.0, 0.82], 8);
  // Layered scholar waist belt & braided gold cord
  matteB.addCylinder(0.186, 0.194, 0.080, B_PELVIS, 'trim', [0, 0.945, 0], null, [1.02, 1.0, 0.74], 10);
  metalB.addCylinder(0.194, 0.194, 0.022, B_PELVIS, 'metal', [0, 0.945, 0], null, [1.03, 1.0, 0.75], 10);
  metalB.addSphere(0.032, B_PELVIS, 'metalBright', [0, 0.945, -0.148], [1.0, 1.0, 0.6], 7, 6);

  // Bound star-atlas book suspended cleanly at left hip (-0.21, 0.82, 0.02)
  const bx = -0.215, by = 0.815, bz = 0.015;
  matteB.addBox(0.024, 0.14, 0.032, B_PELVIS, 'leatherDark', [-0.195, 0.90, 0.015], [0, 0, 0.18]);
  // Leather book covers + spine
  matteB.addBox(0.056, 0.21, 0.16, B_PELVIS, 'leather', [bx, by, bz], [0.08, 0.10, 0.14]);
  // Crisp cream pages block tucked between covers
  matteB.addBox(0.040, 0.192, 0.148, B_PELVIS, 'cloth', [bx - 0.004, by, bz - 0.008], [0.08, 0.10, 0.14]);
  // Gold book corner clasps & central star ornament
  metalB.addBox(0.062, 0.036, 0.036, B_PELVIS, 'metal', [bx, by + 0.075, bz - 0.055], [0.08, 0.10, 0.14]);
  metalB.addBox(0.062, 0.036, 0.036, B_PELVIS, 'metal', [bx, by - 0.075, bz - 0.055], [0.08, 0.10, 0.14]);
  metalB.addBox(0.064, 0.044, 0.044, B_PELVIS, 'metalBright', [bx, by, bz], [0.08, 0.10, 0.14]);
  // Hanging silk bookmark tassel
  matteB.addBox(0.014, 0.08, 0.022, B_PELVIS, 'trim', [bx - 0.015, by - 0.125, bz - 0.01], [0, 0, 0.15]);

  // --- WIDE FLARED BELL SLEEVES (DRAMATIC SCHOLAR SILHOUETTE!) ---
  for (const side of [-1, 1]) {
    const sx = side * 0.225;
    const bU = side < 0 ? B_ARM_LU : B_ARM_RU;
    const bL = side < 0 ? B_ARM_LL : B_ARM_RL;

    matteB.addSphere(0.066, bU, 'primary', [sx, 1.335, 0], null, 8, 7);
    matteB.addCylinder(0.066, 0.078, 0.27, bU, 'primary', [sx, 1.205, 0], null, [1.0, 1.0, 1.05], 8);
    // Wide flared hanging bell cuff on lower arm!
    matteB.addCylinder(0.078, 0.125, 0.23, bL, 'primary', [sx, 0.968, 0.012], [0.08, 0, 0], [0.92, 1.0, 1.24], 9);
    // Inner ivory sleeve cuff lining
    matteB.addCylinder(0.062, 0.102, 0.045, bL, 'secondary', [sx, 0.872, 0.018], [0.08, 0, 0], [0.90, 1.0, 1.20], 9);
    // Gold embroidered sleeve hem band
    metalB.addCylinder(0.118, 0.127, 0.026, bL, 'metal', [sx, 0.865, 0.020], [0.08, 0, 0], [0.93, 1.0, 1.25], 9);
    // Hands emerging gracefully from bell cuffs
    matteB.addCapsule(0.038, 0.042, bL, 'skin', [sx, 0.815, -0.008], null, [0.88, 1.0, 1.04], 7);
  }

  // --- LONG ARTICULATED ROBE SKIRT (SPLITS CLEANLY FOR WALK, SIT, BIKE & HORSE!) ---
  // Upper pelvic robe skirt flared gently around hips
  matteB.addCylinder(0.186, 0.245, 0.26, B_PELVIS, 'primary', [0, 0.78, 0], null, [1.04, 1.0, 0.82], 10);
  // Center front ivory embroidered tabard/stole strip (drapes cleanly over lower robe with zero gap!)
  addClothPanel(matteB, B_PELVIS, 'secondary', 0.115, 0.165, 0.45, 0.024, [0, 0.67, -0.178], [-0.05, 0, 0]);
  metalB.addBox(0.168, 0.026, 0.028, B_PELVIS, 'metal', [0, 0.455, -0.188], [-0.05, 0, 0]);
  // Center rear sweeping robe tail on B_SASH (flows cleanly when running or draped behind horse saddle!)
  addClothPanel(matteB, B_SASH, 'primary', 0.24, 0.38, 0.72, 0.026, [0, 0.54, 0.165], [0.12, 0, 0]);
  metalB.addBox(0.38, 0.030, 0.030, B_SASH, 'metal', [0, 0.20, 0.208], [0.12, 0, 0]);

  for (const side of [-1, 1]) {
    const lx = side * 0.105;
    const bU = side < 0 ? B_LEG_LU : B_LEG_RU;
    const bL = side < 0 ? B_LEG_LL : B_LEG_RL;
    const bF = side < 0 ? B_FOOT_L : B_FOOT_R;

    // Articulated leg-bound robe skirt flutes so knees never poke awkwardly through fabric!
    matteB.addCylinder(0.118, 0.138, 0.42, bU, 'primary', [lx * 1.06, 0.66, 0], null, [1.05, 1.0, 1.12], 9);
    matteB.addCylinder(0.132, 0.158, 0.34, bL, 'primary', [lx * 1.08, 0.31, 0], null, [1.04, 1.0, 1.12], 9);
    // Gold embroidered robe hem ring around lower skirt
    metalB.addCylinder(0.155, 0.162, 0.028, bL, 'metal', [lx * 1.08, 0.155, 0], null, [1.05, 1.0, 1.12], 9);
    // Neat dark stockings & scholar shoes underneath
    matteB.addCylinder(0.048, 0.046, 0.10, bF, 'primaryDark', [lx, 0.10, 0], null, null, 8);
    matteB.addBox(0.104, 0.056, 0.218, bF, 'leather', [lx, 0.052, -0.040]);
    matteB.addSphere(0.052, bF, 'leather', [lx, 0.048, -0.142], [0.95, 0.56, 1.05], 7, 5);
    matteB.addBox(0.110, 0.022, 0.230, bF, 'leatherDark', [lx, 0.011, -0.045]);
  }

  // --- GLOWING WALKING STAFF-LANTERN ON B_PROP (HELD IN RIGHT HAND WALKING, SLUNG ON BACK MOUNTED!) ---
  // Bind-pose origin of B_PROP is exact right palm: (0.225, 0.82, -0.02)
  const sx = 0.225, sz = -0.025;
  // Main carved wooden walking staff shaft (from ground ferrule y=0.08 up to crook base y=1.68)
  matteB.addTube([sx, 0.09, sz], [sx, 1.66, sz], 0.017, 0.020, B_PROP, 'wood', 8);
  // Brass ground ferrule & carved grip bands
  metalB.addCylinder(0.021, 0.015, 0.068, B_PROP, 'metalDark', [sx, 0.092, sz], null, null, 8);
  metalB.addCylinder(0.023, 0.023, 0.085, B_PROP, 'leather', [sx, 0.82, sz], null, null, 8);
  metalB.addCylinder(0.025, 0.025, 0.022, B_PROP, 'metal', [sx, 0.87, sz], null, null, 8);
  metalB.addCylinder(0.025, 0.025, 0.022, B_PROP, 'metal', [sx, 0.77, sz], null, null, 8);
  metalB.addCylinder(0.026, 0.022, 0.048, B_PROP, 'metal', [sx, 1.64, sz], null, null, 8);

  // Graceful shepherd's-crook wooden arch curving forward above head height
  matteB.addTube([sx, 1.66, sz], [sx, 1.84, sz - 0.03], 0.016, 0.017, B_PROP, 'wood', 7);
  matteB.addTube([sx, 1.84, sz - 0.03], [sx, 1.94, sz - 0.11], 0.015, 0.016, B_PROP, 'wood', 7);
  matteB.addTube([sx, 1.94, sz - 0.11], [sx, 1.91, sz - 0.20], 0.014, 0.015, B_PROP, 'wood', 7);
  metalB.addSphere(0.022, B_PROP, 'metalBright', [sx, 1.90, sz - 0.21], null, 7, 6);

  // Suspended ornate hexagonal brass lantern hanging from crook tip!
  const lnx = sx, lny = 1.74, lnz = sz - 0.19;
  metalB.addCylinder(0.007, 0.007, 0.095, B_PROP, 'metal', [lnx, lny + 0.115, lnz], null, null, 5);
  metalB.addCylinder(0.018, 0.068, 0.055, B_PROP, 'metal', [lnx, lny + 0.062, lnz], null, null, 6);
  metalB.addCylinder(0.056, 0.022, 0.042, B_PROP, 'metalDark', [lnx, lny - 0.072, lnz], null, null, 6);
  // 4 thin lantern cage ribs
  for (const [rx, rz] of [[-0.048, 0], [0.048, 0], [0, -0.048], [0, 0.048]]) {
    metalB.addCylinder(0.007, 0.007, 0.11, B_PROP, 'metal', [lnx + rx, lny - 0.005, lnz + rz], null, null, 5);
  }
  // Luminous glowing lantern crystal/glass orb (self-lit glowB!)
  glowB.addSphere(0.052, B_PROP, 'glow', [lnx, lny - 0.004, lnz], [0.95, 1.15, 0.95], 9, 8);
  glowB.addSphere(0.034, B_PROP, 'glowCore', [lnx, lny - 0.004, lnz], null, 7, 6);

  // Small flowing banner pennant tied below the shepherd's crook (omitted if NO_BANNER)
  if (hasBanner) {
    addPennantCloth(matteB, metalB, B_PROP, 'banner', 'metal', sx, 1.62, sz + 0.032, 0.13, 0.36, 0.12, hasGoldTrim);
  }
}

// ============================================================================
// CLASS 4: MENDER — Layered crossover tunic, wide obi sash with rear knot &
// long flowing sash ribbons, hanging charms/bells on cords, soft cap, satchel.
// ============================================================================
function buildMender(matteB, metalB, _glowB, hairStyle, hasBanner, hasGoldTrim) {
  addHeadAndFace(matteB, { masked: false });
  addHairGeometry(matteB, hairStyle, { hatMode: 'cap' });

  // --- SOFT DRAPED HEALER CAP WITH RIBBON TAILS ---
  // Charming tilted soft beret / scholar pillbox crown
  matteB.addSphere(0.156, B_HEAD, 'primary', [-0.012, 1.682, 0.010], [1.08, 0.72, 1.08], 12, 8);
  matteB.addCylinder(0.152, 0.156, 0.044, B_HEAD, 'trim', [0, 1.648, 0.008], [0.04, 0, -0.08], [1.02, 1.0, 1.04], 12);
  // Gold charm brooch pinned on front-right cap band
  metalB.addSphere(0.024, B_HEAD, 'metal', [0.105, 1.658, -0.102], [1.0, 1.0, 0.6], 7, 6);
  matteB.addSphere(0.014, B_HEAD, 'jade', [0.105, 1.658, -0.114], null, 6, 5);
  // Soft cap button finial on top
  metalB.addSphere(0.020, B_HEAD, 'metal', [-0.018, 1.792, 0.012], [1.0, 0.65, 1.0], 7, 5);
  // Twin trailing silk cap ribbons draping down sides of back of head (clear of ponytails & buns!)
  addClothPanel(matteB, B_HEAD, 'trim', 0.036, 0.050, 0.20, 0.010, [-0.082, 1.545, 0.145], [0.22, -0.22, -0.18]);
  addClothPanel(matteB, B_HEAD, 'trim', 0.036, 0.048, 0.17, 0.010, [0.082, 1.558, 0.145], [0.22, 0.22, 0.16]);

  // --- LAYERED CROSSOVER TUNIC & SHOULDER SHAWL ---
  matteB.addCylinder(0.200, 0.172, 0.41, B_SPINE, 'primary', [0, 1.17, 0], null, [1.0, 1.0, 0.69], 10);
  // Crisp ivory inner under-tunic crossover V-collar
  matteB.addCylinder(0.115, 0.135, 0.068, B_SPINE, 'secondary', [0, 1.388, 0.002], null, [1.02, 1.0, 0.88], 9);
  matteB.addBox(0.044, 0.25, 0.026, B_SPINE, 'secondary', [-0.045, 1.24, -0.128], [0, 0, -0.34]);
  matteB.addBox(0.044, 0.25, 0.026, B_SPINE, 'secondary', [0.045, 1.24, -0.125], [0, 0, 0.34]);
  // Soft layered shoulder capelet shawl (draped cleanly over collar)
  matteB.addCylinder(0.155, 0.238, 0.115, B_SPINE, 'secondary', [0, 1.345, 0.006], null, [1.05, 1.0, 0.78], 10);
  matteB.addCylinder(0.240, 0.244, 0.022, B_SPINE, 'trim', [0, 1.292, 0.006], null, [1.05, 1.0, 0.78], 10);

  // --- BRAIDED CHARM CORD & HANGING TALISMAN BEADS/BELLS ACROSS CHEST ---
  // Diagonal braided charm cord draped cleanly outside the tunic from left shoulder to right waist
  matteB.addTube([-0.145, 1.34, -0.142], [0.155, 1.01, -0.146], 0.011, 0.011, B_SPINE, 'trimDark', 6);
  matteB.addTube([-0.145, 1.34, 0.142], [0.155, 1.01, 0.144], 0.011, 0.011, B_SPINE, 'trimDark', 6);
  // Gleaming brass bells, jade charm discs & coral beads along front cord
  const frontCharms = [
    [-0.08, 1.27, -0.146, 'metal', 0.022],
    [-0.02, 1.20, -0.148, 'jade', 0.025],
    [0.04, 1.13, -0.148, 'metal', 0.022],
    [0.10, 1.06, -0.149, 'coral', 0.021],
  ];
  for (const [cx, cy, cz, tag, r] of frontCharms) {
    if (tag === 'metal') metalB.addSphere(r, B_SPINE, tag, [cx, cy, cz], null, 7, 6);
    else matteB.addSphere(r, B_SPINE, tag, [cx, cy, cz], [1.0, 1.0, 0.55], 7, 6);
  }
  // Satchel diagonal leather shoulder strap (right shoulder to left-back hip!)
  matteB.addTube([0.14, 1.36, -0.108], [-0.17, 0.94, -0.115], 0.016, 0.016, B_SPINE, 'leather', 6);
  matteB.addTube([0.14, 1.36, 0.112], [-0.17, 0.94, 0.122], 0.016, 0.016, B_SPINE, 'leather', 6);

  // --- WIDE CEREMONIAL OBI WAIST SASH, HUGE REAR BOW & FLOWING SASH STREAMERS ---
  matteB.addCapsule(0.150, 0.12, B_PELVIS, 'cloth', [0, 0.89, 0], [0, 0, Math.PI * 0.5], [0.90, 1.0, 0.78], 8);
  // Wide layered obi waist wrap
  matteB.addCylinder(0.194, 0.198, 0.125, B_PELVIS, 'trim', [0, 0.965, 0], null, [1.04, 1.0, 0.75], 10);
  // Braided gold waist charm cord wrapped over center of obi
  metalB.addCylinder(0.201, 0.201, 0.022, B_PELVIS, 'metal', [0, 0.968, 0], null, [1.04, 1.0, 0.76], 10);
  // Front braided charm knot & hanging jade/gold charm pendant
  metalB.addSphere(0.028, B_PELVIS, 'metal', [0.065, 0.968, -0.152], null, 7, 6);
  matteB.addTube([0.065, 0.95, -0.154], [0.072, 0.80, -0.160], 0.008, 0.008, B_PELVIS, 'trimDark', 5);
  matteB.addSphere(0.028, B_PELVIS, 'jade', [0.072, 0.84, -0.160], [1.0, 1.15, 0.50], 7, 6);
  metalB.addSphere(0.022, B_PELVIS, 'metal', [0.074, 0.78, -0.162], null, 7, 6);

  // Iconic sculpted rear obi bow / knot (unmistakable silhouette from 6m behind!)
  matteB.addBox(0.11, 0.095, 0.072, B_PELVIS, 'trimDark', [0, 0.975, 0.162]);
  matteB.addCapsule(0.056, 0.11, B_PELVIS, 'trim', [-0.115, 0.985, 0.168], [0, -0.22, Math.PI * 0.44], [0.85, 1.0, 0.58], 8);
  matteB.addCapsule(0.056, 0.11, B_PELVIS, 'trim', [0.115, 0.985, 0.168], [0, 0.22, -Math.PI * 0.44], [0.85, 1.0, 0.58], 8);
  metalB.addSphere(0.026, B_PELVIS, 'metal', [0, 0.975, 0.198], [1.0, 1.0, 0.6], 7, 6);

  // Twin long flowing sash streamers hanging from the rear bow on B_SASH!
  addClothPanel(matteB, B_SASH, 'trim', 0.085, 0.125, 0.54, 0.016, [-0.095, 0.675, 0.195], [0.14, 0, -0.12]);
  addClothPanel(matteB, B_SASH, 'trim', 0.085, 0.125, 0.54, 0.016, [0.095, 0.675, 0.195], [0.14, 0, 0.12]);
  // Gold embroidered bar near ends of both sash tails + dangling gold bell charms!
  metalB.addBox(0.124, 0.022, 0.020, B_SASH, 'metal', [-0.125, 0.445, 0.228], [0.14, 0, -0.12]);
  metalB.addBox(0.124, 0.022, 0.020, B_SASH, 'metal', [0.125, 0.445, 0.228], [0.14, 0, 0.12]);
  metalB.addSphere(0.022, B_SASH, 'metal', [-0.132, 0.395, 0.236], null, 7, 6);
  metalB.addSphere(0.022, B_SASH, 'metal', [0.132, 0.395, 0.236], null, 7, 6);
  // Hanging rear charm cord with wooden/jade beads on right hip
  matteB.addTube([0.195, 0.94, 0.06], [0.215, 0.74, 0.08], 0.008, 0.008, B_PELVIS, 'trimDark', 5);
  matteB.addSphere(0.022, B_PELVIS, 'wood', [0.205, 0.85, 0.07], null, 6, 5);
  matteB.addSphere(0.026, B_PELVIS, 'jade', [0.212, 0.79, 0.076], [1.0, 1.0, 0.55], 7, 6);
  metalB.addSphere(0.022, B_PELVIS, 'metal', [0.216, 0.73, 0.082], null, 7, 6);

  // Banner pennant ribbon hanging from center of rear sash bow (omitted if NO_BANNER)
  if (hasBanner) {
    addPennantCloth(matteB, metalB, B_SASH, 'banner', 'metal', 0, 0.94, 0.202, 0.145, 0.46, 0.16, hasGoldTrim);
  }

  // --- HERBALIST LEATHER SATCHEL AT LEFT-BACK HIP ---
  const stX = -0.195, stY = 0.825, stZ = 0.095;
  // Main rounded leather satchel body
  matteB.addBox(0.095, 0.175, 0.19, B_PELVIS, 'leather', [stX, stY, stZ], [0.06, -0.32, 0.14]);
  // Folded over top satchel flap in lighter leather
  matteB.addBox(0.106, 0.095, 0.20, B_PELVIS, 'leatherLight', [stX - 0.008, stY + 0.048, stZ + 0.004], [0.06, -0.32, 0.14]);
  // Gleaming brass buckle clasp
  metalB.addBox(0.024, 0.042, 0.036, B_PELVIS, 'metal', [stX - 0.056, stY + 0.005, stZ + 0.020], [0.06, -0.32, 0.14]);
  // Tiny herb sprig & rolled parchment note tucked under satchel flap (pure healer flavor!)
  matteB.addCylinder(0.020, 0.020, 0.13, B_PELVIS, 'secondary', [stX - 0.01, stY + 0.105, stZ - 0.03], [0.25, -0.3, 0.15], null, 7);
  matteB.addSphere(0.032, B_PELVIS, 'herb', [stX - 0.02, stY + 0.115, stZ + 0.045], [0.9, 1.2, 0.9], 6, 5);

  // --- LAYERED TUNIC LOWER SKIRT PANELS (FRONT & SIDES) ---
  addClothPanel(matteB, B_PELVIS, 'primary', 0.17, 0.23, 0.28, 0.020, [0, 0.77, -0.146], [-0.08, 0, 0]);
  matteB.addBox(0.23, 0.022, 0.024, B_PELVIS, 'secondary', [0, 0.64, -0.156], [-0.08, 0, 0]);

  // --- ARMS (SOFT DRAPED CUFFED SLEEVES WITH TIED WRIST RIBBONS) ---
  for (const side of [-1, 1]) {
    const sx = side * 0.225;
    const bU = side < 0 ? B_ARM_LU : B_ARM_RU;
    const bL = side < 0 ? B_ARM_LL : B_ARM_RL;

    matteB.addSphere(0.062, bU, 'primary', [sx, 1.335, 0], null, 8, 7);
    matteB.addCylinder(0.062, 0.064, 0.26, bU, 'primary', [sx, 1.21, 0], null, null, 8);
    // Soft puffy forearm sleeve gathered at wrist with trim ribbon
    matteB.addSphere(0.064, bL, 'secondary', [sx, 1.07, 0], null, 8, 7);
    matteB.addCylinder(0.072, 0.080, 0.175, bL, 'primary', [sx, 0.985, 0], null, [0.96, 1.0, 1.08], 8);
    matteB.addCylinder(0.056, 0.052, 0.044, bL, 'trim', [sx, 0.885, 0], null, null, 8);
    metalB.addSphere(0.015, bL, 'metal', [sx + side * 0.054, 0.885, 0], null, 6, 5);
    // Warm hands
    matteB.addCapsule(0.038, 0.042, bL, 'skin', [sx, 0.815, -0.006], null, [0.88, 1.0, 1.05], 7);
  }

  // --- PLEATED TRAVEL TROUSERS, WRAPPED GAITERS & SOFT BOOTS ---
  for (const side of [-1, 1]) {
    const lx = side * 0.105;
    const bU = side < 0 ? B_LEG_LU : B_LEG_RU;
    const bL = side < 0 ? B_LEG_LL : B_LEG_RL;
    const bF = side < 0 ? B_FOOT_L : B_FOOT_R;

    // Roomy pleated culotte thighs
    matteB.addSphere(0.084, bU, 'cloth', [lx, 0.86, 0], null, 8, 7);
    matteB.addCylinder(0.092, 0.088, 0.40, bU, 'cloth', [lx, 0.67, 0], null, [1.04, 1.0, 1.06], 9);
    // Side tunic coat panels over outer hips
    matteB.addBox(0.036, 0.22, 0.175, bU, 'primary', [side * 0.188, 0.80, 0], [0, 0, side * 0.12]);
    // Wrapped ivory cloth shin gaiters with crossed tie bands
    matteB.addSphere(0.068, bL, 'cloth', [lx, 0.47, 0], null, 8, 7);
    matteB.addCylinder(0.068, 0.058, 0.32, bL, 'secondary', [lx, 0.295, 0], null, null, 9);
    matteB.addCylinder(0.071, 0.070, 0.022, bL, 'trim', [lx, 0.41, 0], null, null, 9);
    matteB.addCylinder(0.066, 0.065, 0.018, bL, 'trim', [lx, 0.30, 0], null, null, 9);
    matteB.addCylinder(0.062, 0.061, 0.018, bL, 'trim', [lx, 0.20, 0], null, null, 9);
    // Soft laced leather boots
    matteB.addBox(0.110, 0.060, 0.218, bF, 'leather', [lx, 0.056, -0.038]);
    matteB.addSphere(0.055, bF, 'leather', [lx, 0.052, -0.136], [1.0, 0.58, 0.96], 7, 5);
    matteB.addBox(0.116, 0.024, 0.232, bF, 'leatherDark', [lx, 0.012, -0.044]);
  }
}

// ---------- Template & GPU Geometry Cache ----------

function getCostumeTemplate(look) {
  const key = costumeShapeKey(look);
  let entry = templateCache.get(key);
  if (entry) return entry;

  const matteB = new SkinnedBuilder();
  const metalB = new SkinnedBuilder();
  const glowB = new SkinnedBuilder();

  const hasB = hasBannerSelected(look.banner);
  const hasGoldTrim = look.trim === 1;
  const hs = look.hairStyle || 'short';

  if (look.cls === 'pathfinder') {
    buildPathfinder(matteB, metalB, glowB, hs, hasB, hasGoldTrim);
  } else if (look.cls === 'sage') {
    buildSage(matteB, metalB, glowB, hs, hasB, hasGoldTrim);
  } else if (look.cls === 'mender') {
    buildMender(matteB, metalB, glowB, hs, hasB, hasGoldTrim);
  } else {
    buildWarden(matteB, metalB, glowB, hs, hasB, hasGoldTrim);
  }

  entry = {
    matteTpl: matteB.buildTemplate(),
    metalTpl: metalB.vertexCount > 0 ? metalB.buildTemplate() : null,
    glowTpl: glowB.vertexCount > 0 ? glowB.buildTemplate() : null,
  };
  templateCache.set(key, entry);
  return entry;
}

export function acquireCostumeGeometries(look) {
  const key = costumeLookKey(look);
  let entry = geoCache.get(key);
  if (!entry) {
    const tpl = getCostumeTemplate(look);
    const cmap = buildCostumeColorMap(look);
    const matteGeo = geometryFromTemplate(tpl.matteTpl, cmap);
    const metalGeo = tpl.metalTpl ? geometryFromTemplate(tpl.metalTpl, cmap) : null;
    const glowGeo = tpl.glowTpl ? geometryFromTemplate(tpl.glowTpl, cmap) : null;
    // Generous bounding sphere for tall banner pole / staff-lantern
    for (const g of [matteGeo, metalGeo, glowGeo]) {
      if (g) g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.15, 0), 2.8);
    }
    entry = { matteGeo, metalGeo, glowGeo, refs: 0 };
    geoCache.set(key, entry);
  }
  entry.refs++;
  return { key, matteGeo: entry.matteGeo, metalGeo: entry.metalGeo, glowGeo: entry.glowGeo };
}

export function releaseCostumeGeometries(key) {
  if (!key) return;
  const entry = geoCache.get(key);
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  if (entry.refs === 0) {
    entry.matteGeo?.dispose();
    entry.metalGeo?.dispose();
    entry.glowGeo?.dispose();
    geoCache.delete(key);
  }
}

/**
 * In-place recolor optimization when customizing a single unique instance without geometry churn.
 */
export function tryRecolorCostumeInPlace(prevKey, nextLook) {
  const nextKey = costumeLookKey(nextLook);
  const entry = geoCache.get(prevKey);
  if (!entry || entry.refs !== 1 || geoCache.has(nextKey)) return null;

  geoCache.delete(prevKey);
  const cmap = buildCostumeColorMap(nextLook);
  if (entry.matteGeo) applyVertexColors(entry.matteGeo, cmap);
  if (entry.metalGeo) applyVertexColors(entry.metalGeo, cmap);
  if (entry.glowGeo) applyVertexColors(entry.glowGeo, cmap);
  geoCache.set(nextKey, entry);
  return { key: nextKey, matteGeo: entry.matteGeo, metalGeo: entry.metalGeo, glowGeo: entry.glowGeo };
}
