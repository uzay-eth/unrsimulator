// Stylized low-poly Nevada campus commuter bicycle (owner: Neon A).
// 2 draw calls total (metallic frame/rims/bars/spokes + matte rubber tyres/saddle/grips),
// rigidly skinned to 7 bones so wheels spin, crank orbits, pedals stay level, and fork steers.
// Designed for instant readability from directly behind at normal follow-camera distance (6.5 m)
// as well as 3/4 and side views: chunky dark rubber tyres, bright light-silver alloy rims visible
// along both flanks, wide swept silver handlebars extending cleanly outside the rider's shoulders,
// crisp cobalt frame & seat stays, and solid shadow casting under both wheels.
// Shares GPU geometries & materials across all avatar instances via reference counting.

import * as THREE from 'three';
import { SkinnedBuilder } from './geo.js';
import { PALETTE } from '../atmosphere/palette.js';
import { patchCharacterNightMaterial } from './nightMat.js';

export const BIKE_METRICS = {
  wheelRadius: 0.35,
  frontWheelZ: -0.60,
  rearWheelZ: 0.56,
  crankY: 0.32,
  crankZ: 0.08,
  crankRadius: 0.165,
  pedalHalfX: 0.185,
  saddleY: 0.91,
  saddleZ: 0.26,
  gripX: 0.370,        // Wide bars (~0.87 m total tip-to-tip) clearly visible past rider shoulders from behind
  gripY: 1.09,
  gripZ: -0.21,
  steerPivotY: 0.79,
  steerPivotZ: -0.39,
};

const B_FRAME = 0;
const B_STEER = 1;
const B_WHEEL_F = 2;
const B_WHEEL_R = 3;
const B_CRANK = 4;
const B_PEDAL_L = 5;
const B_PEDAL_R = 6;

// Ref-counted shared bike geometries (by frameHex) and materials so 24+ remote players
// pay zero duplicate GPU buffer/material cost and dispose() cleanly frees everything when unused.
const bikeGeoCache = new Map(); // frameHex -> { metalGeo, matteGeo, refs }
let sharedMetalMat = null;
let sharedMatteMat = null;
let matRefs = 0;

function acquireBikeMaterials() {
  if (!sharedMetalMat) {
    sharedMetalMat = patchCharacterNightMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.30,
        metalness: 0.42,
      }),
      { bikeLights: true },
    );
  }
  if (!sharedMatteMat) {
    sharedMatteMat = patchCharacterNightMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.88,
        metalness: 0.04,
      }),
    );
  }
  matRefs++;
  return { metalMat: sharedMetalMat, matteMat: sharedMatteMat };
}

function releaseBikeMaterials() {
  matRefs = Math.max(0, matRefs - 1);
  if (matRefs === 0) {
    sharedMetalMat?.dispose();
    sharedMatteMat?.dispose();
    sharedMetalMat = null;
    sharedMatteMat = null;
  }
}

function addWheelGeometry(metalB, matteB, boneIdx, cx, cy, cz, radius) {
  // Chunky dark rubber commuter/gravel tyre (11.2 cm tread width -> clearly reads & casts shadow from behind!)
  // Torus lies in XY before rotY(PI/2), so local Z scales lateral X width while keeping bottom strictly on y = 0.
  const tireTube = 0.046;
  const tireR = radius - tireTube; // 0.304 -> outer radius = 0.350, inner bead = 0.258
  const tireGeo = new THREE.TorusGeometry(tireR, tireTube, 10, 24);
  matteB.addTransformed(tireGeo, boneIdx, 'tire', [cx, cy, cz], [0, Math.PI * 0.5, 0], [1.0, 1.0, 1.18]);

  // Deep-section bright light-silver alloy rim inner barrel
  const rimCoreR = tireR - 0.044; // 0.260
  const rimCoreGeo = new THREE.TorusGeometry(rimCoreR, 0.024, 8, 24);
  metalB.addTransformed(rimCoreGeo, boneIdx, 'rim', [cx, cy, cz], [0, Math.PI * 0.5, 0], [1.0, 1.0, 1.92]);

  // Dual machined bright-silver rim bead flanges along left & right flanks:
  // at r = 0.270 the tyre ellipse has narrowed to +-0.036 m, so these crisp silver rings at +-0.050 m
  // gleam visibly along BOTH edges of the rear and front wheels even when viewed straight from behind!
  for (const side of [-1, 1]) {
    const flangeGeo = new THREE.TorusGeometry(tireR - 0.034, 0.0115, 6, 24);
    metalB.addTransformed(flangeGeo, boneIdx, 'rim', [cx + side * 0.050, cy, cz], [0, Math.PI * 0.5, 0]);
  }

  // Wide center hub + silver spoke flanges
  metalB.addCylinder(0.032, 0.032, 0.135, boneIdx, 'darkMetal', [cx, cy, cz], [0, 0, Math.PI * 0.5], null, 8);
  metalB.addCylinder(0.046, 0.046, 0.012, boneIdx, 'rim', [cx - 0.052, cy, cz], [0, 0, Math.PI * 0.5], null, 10);
  metalB.addCylinder(0.046, 0.046, 0.012, boneIdx, 'rim', [cx + 0.052, cy, cz], [0, 0, Math.PI * 0.5], null, 10);

  // 12 crisp dished silver spokes (6 pairs flaring from wide hub flanges to center rim -> V-cone visible from behind!)
  const spokeR = rimCoreR - 0.014;
  for (let i = 0; i < 6; i++) {
    const ang = (i * Math.PI) / 3;
    const dy = Math.cos(ang) * spokeR;
    const dz = Math.sin(ang) * spokeR;
    for (const side of [-1, 1]) {
      const aOff = side * 0.048;
      const rOff = side * 0.010;
      metalB.addTube(
        [cx + aOff, cy, cz],
        [cx + rOff, cy + dy, cz + dz],
        0.0055,
        0.0055,
        boneIdx,
        'spoke',
        4,
      );
    }
  }
}

function buildBikeGeometries(frameHex) {
  const M = BIKE_METRICS;
  const R = M.wheelRadius;

  const metalB = new SkinnedBuilder();
  const matteB = new SkinnedBuilder();

  // Key frame junction points
  const bb = [0, M.crankY, M.crankZ];
  const headTop = [0, 0.87, -0.37];
  const headBot = [0, 0.69, -0.43];
  const seatTop = [0, 0.77, 0.25];
  const rearAxleL = [-0.076, R, M.rearWheelZ];
  const rearAxleR = [0.076, R, M.rearWheelZ];
  const frontAxleL = [-0.076, R, M.frontWheelZ];
  const frontAxleR = [0.076, R, M.frontWheelZ];

  // 1. Bold diamond frame tubes (luminous Nevada cobalt blue -> pops cleanly against dark clothing & tyres)
  metalB.addTube(headBot, headTop, 0.027, 0.027, B_FRAME, 'frame', 8); // head tube
  metalB.addTube(headTop, seatTop, 0.022, 0.022, B_FRAME, 'frame', 8); // top tube
  metalB.addTube(headBot, bb, 0.026, 0.026, B_FRAME, 'frame', 8); // down tube
  metalB.addTube(bb, seatTop, 0.023, 0.023, B_FRAME, 'frame', 8); // seat tube

  // Wide rear triangle (chain stays + twin seat stays framing the chunky rear wheel clearly from behind!)
  metalB.addTube([-0.036, M.crankY, M.crankZ], rearAxleL, 0.015, 0.016, B_FRAME, 'frame', 6);
  metalB.addTube([0.036, M.crankY, M.crankZ], rearAxleR, 0.015, 0.016, B_FRAME, 'frame', 6);
  metalB.addTube([-0.024, 0.75, 0.25], rearAxleL, 0.015, 0.016, B_FRAME, 'frame', 6);
  metalB.addTube([0.024, 0.75, 0.25], rearAxleR, 0.015, 0.016, B_FRAME, 'frame', 6);
  // Crisp silver rear brake bridge sitting squarely on the seat stays just above the tyre
  metalB.addTube([-0.040, 0.635, 0.340], [0.040, 0.635, 0.340], 0.011, 0.011, B_FRAME, 'rim', 6);

  // Bottom bracket shell & bright silver seatpost + clamp
  metalB.addCylinder(0.032, 0.032, 0.11, B_FRAME, 'darkMetal', bb, [0, 0, Math.PI * 0.5], null, 8);
  metalB.addTube(seatTop, [0, M.saddleY - 0.025, M.saddleZ], 0.017, 0.017, B_FRAME, 'rim', 8);
  metalB.addCylinder(0.027, 0.027, 0.028, B_FRAME, 'rim', seatTop, null, null, 8);

  // Sculpted warm saddle-tan cruiser saddle (distinct contrast under hips from behind!)
  matteB.addCapsule(0.064, 0.15, B_FRAME, 'saddle', [0, M.saddleY - 0.008, M.saddleZ + 0.015], [Math.PI * 0.5, 0, 0], [1.28, 1.0, 0.52], 8);
  matteB.addCapsule(0.038, 0.11, B_FRAME, 'saddle', [0, M.saddleY - 0.008, M.saddleZ - 0.085], [Math.PI * 0.5, 0, 0], [0.85, 1.0, 0.46], 6);

  // Compact bright red taillight / rear reflector under saddle + clean unobstructed rear wheel view
  metalB.addBox(0.052, 0.036, 0.024, B_FRAME, 'taillight', [0, 0.855, 0.375]);
  metalB.addTube([0, 0.855, 0.27], [0, 0.855, 0.365], 0.009, 0.009, B_FRAME, 'darkMetal', 5);

  // 2. Steering assembly: wide front fork + bold bright silver riser handlebars + grips + brake levers
  const forkCrown = [0, 0.69, -0.43];
  metalB.addTube([-0.032, 0.69, -0.43], frontAxleL, 0.016, 0.018, B_STEER, 'frame', 6);
  metalB.addTube([0.032, 0.69, -0.43], frontAxleR, 0.016, 0.018, B_STEER, 'frame', 6);
  metalB.addBox(0.11, 0.030, 0.044, B_STEER, 'rim', forkCrown);

  // Stem riser & WIDE swept chrome/silver handlebars (extends to +-0.435 m -> unmistakable past shoulders!)
  const stemTop = [0, 1.045, -0.35];
  metalB.addTube(headTop, stemTop, 0.018, 0.019, B_STEER, 'rim', 8);
  metalB.addCylinder(0.025, 0.025, 0.068, B_STEER, 'darkMetal', stemTop, [0, 0, Math.PI * 0.5], null, 8);

  const barRiseL = [-0.16, 1.085, -0.32];
  const barRiseR = [0.16, 1.085, -0.32];
  const gripStartL = [-0.280, M.gripY, -0.255];
  const gripStartR = [0.280, M.gripY, -0.255];
  const gripEndL = [-(M.gripX + 0.065), M.gripY, M.gripZ + 0.028];
  const gripEndR = [M.gripX + 0.065, M.gripY, M.gripZ + 0.028];

  metalB.addTube(stemTop, barRiseL, 0.016, 0.016, B_STEER, 'rim', 8);
  metalB.addTube(stemTop, barRiseR, 0.016, 0.016, B_STEER, 'rim', 8);
  metalB.addTube(barRiseL, gripStartL, 0.016, 0.016, B_STEER, 'rim', 8);
  metalB.addTube(barRiseR, gripStartR, 0.016, 0.016, B_STEER, 'rim', 8);
  metalB.addTube(gripStartL, gripEndL, 0.015, 0.015, B_STEER, 'rim', 7);
  metalB.addTube(gripStartR, gripEndR, 0.015, 0.015, B_STEER, 'rim', 7);

  // Chunky contrasting grips + bright silver bar-end caps & brake levers (super legible from behind!)
  matteB.addTube(gripStartL, gripEndL, 0.024, 0.024, B_STEER, 'grip', 8);
  matteB.addTube(gripStartR, gripEndR, 0.024, 0.024, B_STEER, 'grip', 8);
  metalB.addSphere(0.025, B_STEER, 'rim', gripEndL, [0.7, 1.0, 1.0], 7, 6);
  metalB.addSphere(0.025, B_STEER, 'rim', gripEndR, [0.7, 1.0, 1.0], 7, 6);
  // Forward-angled silver brake levers + small commuter bell on right bar
  metalB.addTube([-0.27, M.gripY - 0.01, -0.27], [-0.36, M.gripY - 0.025, -0.28], 0.008, 0.007, B_STEER, 'rim', 5);
  metalB.addTube([0.27, M.gripY - 0.01, -0.27], [0.36, M.gripY - 0.025, -0.28], 0.008, 0.007, B_STEER, 'rim', 5);
  metalB.addSphere(0.022, B_STEER, 'rim', [0.22, M.gripY + 0.026, -0.28], [1.0, 0.72, 1.0], 7, 5);

  // Retro chrome commuter headlight on fork crown
  metalB.addCylinder(0.032, 0.026, 0.055, B_STEER, 'rim', [0, 0.74, -0.48], [Math.PI * 0.5, 0, 0], null, 8);
  metalB.addCylinder(0.028, 0.028, 0.010, B_STEER, 'headlight', [0, 0.74, -0.51], [Math.PI * 0.5, 0, 0], null, 8);

  // 3. Front & rear wheels
  addWheelGeometry(metalB, matteB, B_WHEEL_F, 0, R, M.frontWheelZ, R);
  addWheelGeometry(metalB, matteB, B_WHEEL_R, 0, R, M.rearWheelZ, R);

  // 4. Crankset, chainring & chain
  metalB.addCylinder(0.092, 0.092, 0.014, B_CRANK, 'rim', [0.062, M.crankY, M.crankZ], [0, 0, Math.PI * 0.5], null, 12);
  metalB.addTube([-0.075, M.crankY, M.crankZ], [-0.105, M.crankY - M.crankRadius, M.crankZ], 0.013, 0.015, B_CRANK, 'rim', 6);
  metalB.addTube([0.075, M.crankY, M.crankZ], [0.105, M.crankY + M.crankRadius, M.crankZ], 0.013, 0.015, B_CRANK, 'rim', 6);
  metalB.addTube([0.066, M.crankY + 0.082, M.crankZ], [0.066, R + 0.036, M.rearWheelZ], 0.006, 0.006, B_FRAME, 'darkMetal', 4);
  metalB.addTube([0.066, M.crankY - 0.082, M.crankZ], [0.066, R - 0.036, M.rearWheelZ], 0.006, 0.006, B_FRAME, 'darkMetal', 4);

  // 5. Left & right pedals (attached to counter-rotating pedal bones so platforms stay horizontal)
  metalB.addTube([-0.105, M.crankY - M.crankRadius, M.crankZ], [-(M.pedalHalfX + 0.05), M.crankY - M.crankRadius, M.crankZ], 0.009, 0.009, B_PEDAL_L, 'rim', 5);
  matteB.addBox(0.11, 0.026, 0.095, B_PEDAL_L, 'tire', [-M.pedalHalfX, M.crankY - M.crankRadius, M.crankZ]);

  metalB.addTube([0.105, M.crankY + M.crankRadius, M.crankZ], [M.pedalHalfX + 0.05, M.crankY + M.crankRadius, M.crankZ], 0.009, 0.009, B_PEDAL_R, 'rim', 5);
  matteB.addBox(0.11, 0.026, 0.095, B_PEDAL_R, 'tire', [M.pedalHalfX, M.crankY + M.crankRadius, M.crankZ]);

  const colorMap = {
    frame: frameHex,
    rim: 0xeaf0f6,          // Crisp bright light-silver alloy for rims, handlebars & seatpost
    silver: PALETTE.unrSilver,
    spoke: 0xdbe3ec,
    darkMetal: 0x343a44,
    tire: 0x1a1d23,         // Deep charcoal rubber tyre
    saddle: 0x8f5932,       // Warm saddle-tan leather
    grip: 0x2a221d,         // Rich dark espresso-rubber grip
    headlight: 0xfff6da,
    taillight: 0xe6392e,
  };

  return {
    metalGeo: metalB.build(colorMap),
    matteGeo: matteB.build(colorMap),
  };
}

function acquireBikeGeometries(frameHex) {
  let entry = bikeGeoCache.get(frameHex);
  if (!entry) {
    const built = buildBikeGeometries(frameHex);
    entry = { metalGeo: built.metalGeo, matteGeo: built.matteGeo, refs: 0 };
    bikeGeoCache.set(frameHex, entry);
  }
  entry.refs++;
  return entry;
}

function releaseBikeGeometries(frameHex) {
  const entry = bikeGeoCache.get(frameHex);
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  if (entry.refs === 0) {
    entry.metalGeo.dispose();
    entry.matteGeo.dispose();
    bikeGeoCache.delete(frameHex);
  }
}

export function createBicycle(frameHex = 0x1b6ec2) {
  const group = new THREE.Group();
  group.name = 'CampusBicycle';

  const M = BIKE_METRICS;
  const R = M.wheelRadius;

  // Bone hierarchy (exact bind pose)
  const bFrame = new THREE.Bone();
  bFrame.position.set(0, 0, 0);

  const bSteer = new THREE.Bone();
  bSteer.position.set(0, M.steerPivotY, M.steerPivotZ);
  bFrame.add(bSteer);

  const bWheelF = new THREE.Bone();
  bWheelF.position.set(0, R - M.steerPivotY, M.frontWheelZ - M.steerPivotZ); // world (0, R, frontWheelZ)
  bSteer.add(bWheelF);

  const bWheelR = new THREE.Bone();
  bWheelR.position.set(0, R, M.rearWheelZ); // world (0, R, rearWheelZ)
  bFrame.add(bWheelR);

  const bCrank = new THREE.Bone();
  bCrank.position.set(0, M.crankY, M.crankZ);
  bFrame.add(bCrank);

  const bPedalL = new THREE.Bone();
  bPedalL.position.set(-M.pedalHalfX, -M.crankRadius, 0);
  bCrank.add(bPedalL);

  const bPedalR = new THREE.Bone();
  bPedalR.position.set(M.pedalHalfX, M.crankRadius, 0);
  bCrank.add(bPedalR);

  const bones = [bFrame, bSteer, bWheelF, bWheelR, bCrank, bPedalL, bPedalR];
  const skeleton = new THREE.Skeleton(bones);

  const { metalGeo, matteGeo } = acquireBikeGeometries(frameHex);
  const { metalMat, matteMat } = acquireBikeMaterials();

  const metalMesh = new THREE.SkinnedMesh(metalGeo, metalMat);
  metalMesh.name = 'BicycleMetal';
  metalMesh.castShadow = true;
  metalMesh.receiveShadow = true;
  metalMesh.frustumCulled = false;

  const matteMesh = new THREE.SkinnedMesh(matteGeo, matteMat);
  matteMesh.name = 'BicycleMatte';
  matteMesh.castShadow = true;
  matteMesh.receiveShadow = true;
  matteMesh.frustumCulled = false;

  group.add(bFrame);
  group.add(metalMesh);
  group.add(matteMesh);

  // Bind both SkinnedMeshes to this instance's skeleton in exact bind pose
  group.updateMatrixWorld(true);
  metalMesh.bind(skeleton);
  matteMesh.bind(skeleton);

  let disposed = false;

  return {
    group,
    bones: {
      frame: bFrame,
      steer: bSteer,
      wheelF: bWheelF,
      wheelR: bWheelR,
      crank: bCrank,
      pedalL: bPedalL,
      pedalR: bPedalR,
    },
    setPose(wheelAngle, crankAngle, steerAngle = 0) {
      bWheelF.rotation.x = wheelAngle;
      bWheelR.rotation.x = wheelAngle;
      bCrank.rotation.x = crankAngle;
      // Keep pedals level horizontally as crank orbits
      bPedalL.rotation.x = -crankAngle;
      bPedalR.rotation.x = -crankAngle;
      bSteer.rotation.y = steerAngle;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      skeleton.dispose();
      releaseBikeGeometries(frameHex);
      releaseBikeMaterials();
    },
  };
}
