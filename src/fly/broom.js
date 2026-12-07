// Handcrafted wooden flying broom & articulated flowing wind scarf (src/fly).
// Procedural Three.js geometry (zero external assets, zero fetch when broom is off):
//   - Broom: 2 draw calls (matte turned ash wood + layered birch twigs + leather grip/seat,
//     metallic hammered brass bands, nose cap & folding stirrups), 2-bone skeleton so the
//     twig tail flexes organically in climbs, dives, turns, and dash speed.
//   - Scarf: 1 draw call (5-bone skinned collegiate scarf streaming in the slipstream),
//     tinted from the rider's banner or outfit palette.
// Shares ref-counted GPU geometries & materials across local and remote flyers.
import * as THREE from 'three';
import { SkinnedBuilder, geometryFromTemplate, applyVertexColors, shadeHex, mixHex } from '../avatar/geo.js';
import { patchCharacterNightMaterial } from '../avatar/nightMat.js';
import { BANNERS, NO_BANNER } from '../../shared/protocol.js';
import { PALETTE } from '../atmosphere/palette.js';

export const BROOM_METRICS = Object.freeze({
  seatY: 0.78,
  seatZ: 0.08,
  // Grip ramp along the arched front shaft (z = -0.30 -> y = 0.845, z = -0.72 -> y = 0.915)
  handFront: [-0.024, 0.882, -0.52],
  handBack: [0.024, 0.855, -0.36],
  gripZMin: -0.72,
  gripZMax: -0.30,
  gripYAtMax: 0.845,
  gripSlopeYPerNegZ: 0.070 / 0.42,
  // Forward folding brass footrest stirrups so knees bend forward & straddle the shaft
  stirrupX: 0.21,
  stirrupY: 0.41,
  stirrupZ: -0.02,
  tailPivotY: 0.715,
  tailPivotZ: 0.64,
  tailTipZ: 1.62,
  scarfNeckY: 1.24,
  scarfNeckZ: -0.18,
});

const B_SHAFT = 0;
const B_TAIL = 1;

function addTorus(builder, radius, tube, boneIndex, colorTag, pos, rot = null, scale = null, radialSegs = 6, tubularSegs = 12) {
  return builder.addTransformed(new THREE.TorusGeometry(radius, tube, radialSegs, tubularSegs), boneIndex, colorTag, pos, rot, scale);
}

// Shared broom GPU buffers & materials (ref-counted across all active flying players)
let broomCache = null; // { matteGeo, metalGeo, matteMat, metalMat, refs }

function acquireBroomResources() {
  if (!broomCache) {
    const matteB = new SkinnedBuilder();
    const metalB = new SkinnedBuilder();

    // 1. Long, boldly proportioned hand-turned honey-oak racing shaft (-2.18 m prow to +0.64 m waist).
    //    Sweeps upward ahead of the hands so the carved nose & brass finial read clearly past the rider.
    const shaftPts = [
      [0, 1.210, -2.18, 0.032],
      [0, 1.090, -1.68, 0.037],
      [0, 0.990, -1.18, 0.041],
      [0, 0.915, -0.72, 0.044],
      [0, 0.845, -0.30, 0.046],
      [0, 0.765, 0.08, 0.047],
      [0, 0.725, 0.42, 0.040],
      [0, 0.715, 0.64, 0.046],
    ];
    for (let i = 0; i < shaftPts.length - 1; i++) {
      const a = shaftPts[i];
      const b = shaftPts[i + 1];
      const tag = i <= 1 ? 'woodLight' : i % 2 === 0 ? 'woodWarm' : 'wood';
      matteB.addTube([a[0], a[1], a[2]], [b[0], b[1], b[2]], b[3], a[3], B_SHAFT, tag, 10);
    }

    // Gleaming hammered brass prow cap, tapered nose tip & bright fore-shaft accent bands
    metalB.addSphere(0.036, B_SHAFT, 'brassBright', [0, 1.224, -2.230], [1.0, 1.0, 1.9], 8, 7);
    metalB.addCylinder(0.032, 0.037, 0.130, B_SHAFT, 'brass', [0, 1.192, -2.105], [Math.PI * 0.5 + 0.24, 0, 0], null, 10);
    addTorus(metalB, 0.039, 0.0095, B_SHAFT, 'brassBright', [0, 1.174, -2.025], [0.24, 0, 0], null, 6, 12);
    addTorus(metalB, 0.041, 0.009, B_SHAFT, 'brassBright', [0, 1.080, -1.64], [0.22, 0, 0], null, 6, 12);
    addTorus(metalB, 0.044, 0.0085, B_SHAFT, 'brass', [0, 0.990, -1.18], [0.19, 0, 0], null, 6, 12);

    // 2. Extended stitched saddle-leather hand grip wrap (z = -0.68..-0.28) + bright brass end ferrules
    matteB.addTube([0, 0.909, -0.68], [0, 0.841, -0.28], 0.048, 0.046, B_SHAFT, 'leather', 10);
    addTorus(metalB, 0.049, 0.0085, B_SHAFT, 'brassBright', [0, 0.909, -0.68], [0.17, 0, 0], null, 6, 12);
    addTorus(metalB, 0.051, 0.0085, B_SHAFT, 'brassBright', [0, 0.841, -0.28], [0.17, 0, 0], null, 6, 12);
    // Ribbed leather grip wraps for tactile detail
    for (let i = 0; i < 5; i++) {
      const t = (i + 0.5) / 5;
      const gz = -0.66 + t * 0.36;
      const gy = 0.905 - t * 0.061;
      addTorus(matteB, 0.049, 0.0055, B_SHAFT, 'leatherDark', [0, gy, gz], [0.17, 0, 0], null, 5, 10);
    }

    // 3. Sculpted leather saddle bolster under rider hips + forward folding brass footrest stirrups
    matteB.addCapsule(0.056, 0.25, B_SHAFT, 'leather', [0, 0.778, 0.08], [Math.PI * 0.5 + 0.16, 0, 0], [1.26, 1.0, 0.68], 8);
    matteB.addCapsule(0.044, 0.16, B_SHAFT, 'leatherLight', [0, 0.790, 0.06], [Math.PI * 0.5 + 0.16, 0, 0], [1.08, 1.0, 0.52], 7);
    addTorus(metalB, 0.046, 0.008, B_SHAFT, 'brass', [0, 0.742, 0.24], [0.12, 0, 0], null, 6, 12);

    // Swept bronze/brass footrest struts & horizontal foot pegs at (±0.21, 0.41, -0.02)
    for (const side of [-1, 1]) {
      const top = [side * 0.028, 0.795, -0.06];
      const mid = [side * 0.165, 0.585, -0.04];
      const peg = [side * BROOM_METRICS.stirrupX, BROOM_METRICS.stirrupY, BROOM_METRICS.stirrupZ];
      metalB.addTube(top, mid, 0.011, 0.013, B_SHAFT, 'bronze', 6);
      metalB.addTube(mid, peg, 0.010, 0.011, B_SHAFT, 'bronze', 6);
      metalB.addCylinder(0.014, 0.014, 0.105, B_SHAFT, 'brassBright', [side * (BROOM_METRICS.stirrupX + 0.022), BROOM_METRICS.stirrupY, BROOM_METRICS.stirrupZ], [0, 0, Math.PI * 0.5], null, 8);
      metalB.addSphere(0.016, B_SHAFT, 'brass', [side * (BROOM_METRICS.stirrupX + 0.074), BROOM_METRICS.stirrupY, BROOM_METRICS.stirrupZ], null, 6, 5);
    }

    // 4. Triple hammered brass binding ferrules & dark leather collar at tail waist (B_TAIL)
    metalB.addCylinder(0.056, 0.045, 0.072, B_TAIL, 'brass', [0, 0.713, 0.655], [Math.PI * 0.5 + 0.05, 0, 0], null, 12);
    addTorus(metalB, 0.052, 0.009, B_TAIL, 'brassBright', [0, 0.715, 0.625], [0.05, 0, 0], null, 6, 12);
    addTorus(metalB, 0.060, 0.009, B_TAIL, 'brassBright', [0, 0.710, 0.692], [0.05, 0, 0], null, 6, 12);
    addTorus(metalB, 0.092, 0.0095, B_TAIL, 'brassBright', [0, 0.700, 0.775], [0.05, 0, 0], null, 6, 12);
    matteB.addCylinder(0.082, 0.058, 0.072, B_TAIL, 'leatherDark', [0, 0.705, 0.732], [Math.PI * 0.5 + 0.05, 0, 0], null, 10);

    // 5. Lush, long aerodynamic bundled birch-twig tailbrush (z = +0.68..+1.62 m, B_TAIL)
    const coreRings = [
      [0.68, 0.710, 0.056],
      [0.84, 0.698, 0.140],
      [1.08, 0.684, 0.168],
      [1.34, 0.674, 0.106],
      [1.56, 0.668, 0.032],
    ];
    for (let i = 0; i < coreRings.length - 1; i++) {
      const [z0, y0, r0] = coreRings[i];
      const [z1, y1, r1] = coreRings[i + 1];
      const tag = i === 0 ? 'twigDark' : i === 1 ? 'twigMid' : i === 2 ? 'twigWarm' : 'twigTip';
      matteB.addTube([0, y0, z0], [0, y1, z1], r1, r0, B_TAIL, tag, 10);
    }

    // 18 outer sculpted birch-twig bundle ribs & feathered splay fronds for crisp silhouette behind rider
    const twigTags = ['twigLight', 'twigWarm', 'twigMid', 'twigTip'];
    for (let i = 0; i < 18; i++) {
      const ang = (i / 18) * Math.PI * 2 + (i % 2) * 0.08;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const rWaist = 0.052;
      const rMid = 0.172 + (i % 3) * 0.016;
      const rEnd = 0.068 + (i % 2) * 0.026;
      const len = 1.48 + (i % 4) * 0.048;
      const p0 = [ca * rWaist, 0.712 + sa * rWaist, 0.68];
      const p1 = [ca * rMid, 0.686 + sa * rMid * 0.90, 1.08];
      const p2 = [ca * rEnd, 0.670 + sa * rEnd * 0.86, len];
      const tag = twigTags[i % twigTags.length];
      matteB.addTube(p0, p1, 0.024, 0.017, B_TAIL, tag, 5);
      matteB.addTube(p1, p2, 0.006, 0.024, B_TAIL, i % 2 === 0 ? 'twigTip' : tag, 5);
    }

    const colorMap = {
      wood: 0x9e5e26,         // rich warm amber-oak shaft (reads crisply day & night)
      woodWarm: 0xbc7533,     // sunlit golden honey-ash midtone
      woodLight: 0xdc994a,    // bright carved ash prow highlight
      woodDark: 0x693a18,     // toasted chestnut shadow accent
      leather: 0x4f2e1b,      // warm stitched saddle leather
      leatherLight: 0x70462a,
      leatherDark: 0x321c10,
      twigDark: 0x6f4a24,     // tightly bound birch inner stems
      twigMid: 0x9e703a,      // toasted hazel birch twigs
      twigWarm: 0xc4914d,     // warm sunlit birch twigs
      twigLight: 0xdcad62,    // golden straw highlights
      twigTip: 0xf0d28b,      // bright feathered bristle tips
      brass: 0xe6ba4c,        // hammered antique gold-brass
      brassBright: 0xffe686,  // gleaming polished gold-brass prow & bands
      bronze: 0xb4863c,       // burnished bronze footrest struts
    };

    const matteGeo = matteB.build(colorMap);
    const metalGeo = metalB.build(colorMap);
    matteGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.85, -0.25), 2.45);
    metalGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.85, -0.25), 2.45);

    const matteMat = patchCharacterNightMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.66,
        metalness: 0.04,
        // Restrained warm amber floor so oak shaft & birch twigs stay legible at 10:15 PM
        emissive: new THREE.Color(0x321c08),
        emissiveIntensity: 0.22,
      }),
    );
    const metalMat = patchCharacterNightMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.28,
        metalness: 0.44,
        emissive: new THREE.Color(0x543c10),
        emissiveIntensity: 0.38,
      }),
    );

    broomCache = { matteGeo, metalGeo, matteMat, metalMat, refs: 0 };
  }
  broomCache.refs++;
  return broomCache;
}

function releaseBroomResources() {
  if (!broomCache) return;
  broomCache.refs = Math.max(0, broomCache.refs - 1);
  if (broomCache.refs === 0) {
    broomCache.matteGeo.dispose();
    broomCache.metalGeo.dispose();
    broomCache.matteMat.dispose();
    broomCache.metalMat.dispose();
    broomCache = null;
  }
}

// ============================================================================
// Flowing 5-bone articulated collegiate scarf (1 draw call, ref-counted per colors)
// ============================================================================
let scarfTemplate = null;
const scarfGeoCache = new Map();
let scarfMat = null;
let scarfMatRefs = 0;

function getScarfTemplate() {
  if (scarfTemplate) return scarfTemplate;
  const b = new SkinnedBuilder();
  // Collar wrap tucked neatly around the neck (bone 0)
  addTorus(b, 0.118, 0.032, 0, 'main', [0, 0, 0], [Math.PI * 0.5 + 0.12, 0, 0], [1.06, 1.04, 0.82], 6, 14);
  addTorus(b, 0.122, 0.016, 0, 'stripe', [0, -0.016, 0.01], [Math.PI * 0.5 + 0.12, 0, 0], [1.07, 1.05, 0.72], 5, 14);

  // Flowing 4-segment twin-tail scarf ribbon trailing along +z (bones 1..4)
  const segLen = 0.21;
  for (let i = 0; i < 4; i++) {
    const bone = i + 1;
    const z0 = 0.09 + i * segLen;
    const w = 0.145 + i * 0.012;
    const tag = i % 2 === 0 ? 'main' : 'mainShade';
    // Main cloth panel
    b.addBox(w, 0.018, segLen + 0.016, bone, tag, [0.02, -0.015, z0 + segLen * 0.5]);
    // Crisp collegiate accent stripe across each segment
    b.addBox(w + 0.006, 0.021, 0.044, bone, 'stripe', [0.02, -0.015, z0 + segLen * 0.72]);
  }
  // Subtle woven fringe tassels at the trailing tip (bone 4)
  const tipZ = 0.09 + 4 * segLen + 0.035;
  for (let f = -2; f <= 2; f++) {
    b.addBox(0.016, 0.014, 0.075, 4, 'fringe', [0.02 + f * 0.036, -0.016, tipZ]);
  }
  scarfTemplate = b.buildTemplate();
  return scarfTemplate;
}

// The hunt's three "saddle cloth" rewards (look.saddle 0..2, shared/hunt.js) used to dress the horse. The horse is gone;
// the same colours now dress the broom's scarf (student look): main, inner band and piping of each cloth.
export const BROOM_CLOTHS = Object.freeze([
  { name: 'Lakeside', main: 0x1d6699, accent: 0x52bdd6, trim: 0xefd382 },
  { name: 'Sagebrush', main: 0x477a58, accent: 0x8bb896, trim: 0xe3ba6c },
  { name: 'Silver', main: 0xd2dae4, accent: 0x1b3a63, trim: 0xf4f7fc },
]);

export function scarfColorsForLook(look) {
  const cloth = look && Number.isInteger(look.saddle) && look.saddle >= 0 && look.saddle < BROOM_CLOTHS.length ? BROOM_CLOTHS[look.saddle] : null;
  if (cloth) {
    return {
      key: `cloth${look.saddle}`,
      map: { main: cloth.main, mainShade: shadeHex(cloth.main, 0.86), stripe: cloth.accent, fringe: cloth.trim },
    };
  }
  const bi = look && Number.isInteger(look.banner) ? look.banner : NO_BANNER;
  const hasBanner = bi >= 0 && bi < BANNERS.length;
  // High-contrast collegiate scarf: banner house color when chosen, otherwise crisp UNR Silver & Navy-Gold
  const main = hasBanner ? BANNERS[bi].color : 0xe9eff8;
  const stripe = hasBanner
    ? (look?.trim === 1 ? 0xf2ca5e : 0xf4f0e4)
    : PALETTE.unrBlue;
  const fringe = hasBanner ? mixHex(stripe, 0xfff8e6, 0.35) : 0xe8be52;
  return {
    key: `${main}|${stripe}|${fringe}`,
    map: {
      main,
      mainShade: shadeHex(main, 0.86),
      stripe,
      fringe,
    },
  };
}

function acquireScarfGeo(look) {
  const { key, map } = scarfColorsForLook(look);
  let entry = scarfGeoCache.get(key);
  if (!entry) {
    const geo = geometryFromTemplate(getScarfTemplate(), map);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0.55), 1.3);
    entry = { geo, refs: 0 };
    scarfGeoCache.set(key, entry);
  }
  entry.refs++;
  return { key, geo: entry.geo };
}

function releaseScarfGeo(key) {
  if (!key) return;
  const entry = scarfGeoCache.get(key);
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  if (entry.refs === 0) {
    entry.geo.dispose();
    scarfGeoCache.delete(key);
  }
}

function acquireScarfMat() {
  if (!scarfMat) {
    scarfMat = patchCharacterNightMaterial(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.82,
        metalness: 0.02,
      }),
    );
  }
  scarfMatRefs++;
  return scarfMat;
}

function releaseScarfMat() {
  scarfMatRefs = Math.max(0, scarfMatRefs - 1);
  if (scarfMatRefs === 0 && scarfMat) {
    scarfMat.dispose();
    scarfMat = null;
  }
}

/**
 * Create one animated broom + flowing wind scarf visual instance (attached under an avatar Group).
 * `showScarf`: true for student riders (adventurers already have a billowing cape, though scarf can
 * still be toggled dynamically if look changes).
 */
export function createBroomVisual(look = null) {
  const group = new THREE.Group();
  group.name = 'FlyingBroom';

  // ---- Broom skeleton (2 bones: shaft root + flexing tailbrush) ----
  const bShaft = new THREE.Bone();
  bShaft.position.set(0, 0, 0);
  const bTail = new THREE.Bone();
  bTail.position.set(0, BROOM_METRICS.tailPivotY, BROOM_METRICS.tailPivotZ);
  bShaft.add(bTail);
  const broomSkel = new THREE.Skeleton([bShaft, bTail]);

  const res = acquireBroomResources();
  const matteMesh = new THREE.SkinnedMesh(res.matteGeo, res.matteMat);
  matteMesh.name = 'BroomWoodTwigs';
  matteMesh.castShadow = true;
  matteMesh.receiveShadow = true;
  matteMesh.frustumCulled = false;

  const metalMesh = new THREE.SkinnedMesh(res.metalGeo, res.metalMat);
  metalMesh.name = 'BroomBrass';
  metalMesh.castShadow = true;
  metalMesh.receiveShadow = true;
  metalMesh.frustumCulled = false;

  const broomWrap = new THREE.Group();
  broomWrap.name = 'BroomRig';
  broomWrap.add(bShaft, matteMesh, metalMesh);
  broomWrap.updateMatrixWorld(true);
  matteMesh.bind(broomSkel);
  metalMesh.bind(broomSkel);
  group.add(broomWrap);

  // ---- Flowing 5-bone scarf ----
  const scarfWrap = new THREE.Group();
  scarfWrap.name = 'BroomScarf';
  scarfWrap.position.set(0, BROOM_METRICS.scarfNeckY, BROOM_METRICS.scarfNeckZ);
  const sBones = [];
  const segLen = 0.21;
  for (let i = 0; i < 5; i++) {
    const b = new THREE.Bone();
    if (i === 0) b.position.set(0, 0, 0);
    else if (i === 1) b.position.set(0, 0, 0.09);
    else b.position.set(0, 0, segLen);
    if (i > 0) sBones[i - 1].add(b);
    sBones.push(b);
  }
  const scarfSkel = new THREE.Skeleton(sBones);
  let scarfGeoRef = acquireScarfGeo(look);
  const sMat = acquireScarfMat();
  const scarfMesh = new THREE.SkinnedMesh(scarfGeoRef.geo, sMat);
  scarfMesh.name = 'BroomScarfMesh';
  scarfMesh.castShadow = true;
  scarfMesh.receiveShadow = false;
  scarfMesh.frustumCulled = false;
  scarfWrap.add(sBones[0], scarfMesh);
  scarfWrap.updateMatrixWorld(true);
  scarfMesh.bind(scarfSkel);
  group.add(scarfWrap);

  let phase = 0;
  let disposed = false;

  function setLook(nextLook) {
    if (disposed) return;
    // Broom scarf is dropped (Can 2026-12-07): keep scarf mesh hidden for all players and bots.
    scarfWrap.visible = false;
    void nextLook;
  }
  setLook(look);

  function update(dt, state = {}) {
    if (disposed) return;
    const safeDt = Math.min(0.05, Math.max(0, Number(dt) || 0));
    const speed = Math.max(0, Number(state.speed) || 0);
    const vy = Number(state.vy) || 0;
    const bank = Number(state.bank) || 0;
    const grounded = Boolean(state.grounded);

    const speedNorm = Math.min(1.4, speed / 11.2);
    phase += safeDt * (3.8 + speedNorm * 10.5);

    // Subtle buoyant hover bob on the broom + dynamic tailbrush flex in turns, climbs & speed
    const bob = grounded ? 0 : Math.sin(phase * 0.45) * (0.022 * Math.max(0.25, 1 - speedNorm * 0.6));
    broomWrap.position.y = bob;

    const flutter = grounded ? 0 : Math.sin(phase * 1.9) * (0.015 + speedNorm * 0.032);
    const tailPitch = grounded ? 0.04 : Math.max(-0.20, Math.min(0.22, -vy * 0.016 + flutter));
    const tailYaw = grounded ? 0 : Math.max(-0.22, Math.min(0.22, -bank * 0.24 + Math.cos(phase * 1.35) * 0.02 * speedNorm));
    bTail.rotation.set(tailPitch, tailYaw, -bank * 0.12);

    // Sync scarf collar directly onto the rider's forward-leaned neck base & stream tail along +z
    // (+rx rotates +Z ribbon downward under gravity; near-0 streams straight back in slipstream)
    if (scarfWrap.visible) {
      const dashing = Boolean(state.dashing);
      const pelvisY = BROOM_METRICS.seatY + 0.025 + bob;
      const pelvisZ = BROOM_METRICS.seatZ;
      const pelvisPitch = Number.isFinite(state.pelvisPitch)
        ? state.pelvisPitch
        : (grounded ? -0.14 : -(0.16 + Math.min(0.10, speedNorm * 0.08) + (dashing ? 0.06 : 0)));
      const spineLean = Number.isFinite(state.spineLean)
        ? state.spineLean
        : (grounded ? -0.36 : -(0.44 + Math.min(0.22, speedNorm * 0.18) + (dashing ? 0.14 : 0)));
      const spineOriginY = pelvisY + 0.08 * Math.cos(pelvisPitch);
      const spineOriginZ = pelvisZ + 0.08 * Math.sin(pelvisPitch);
      const totPitch = pelvisPitch + spineLean;
      const neckY = spineOriginY + 0.43 * Math.cos(totPitch);
      const neckZ = spineOriginZ + 0.43 * Math.sin(totPitch);
      scarfWrap.position.set(0, neckY, neckZ);
      // Keep lift >= +0.06 so the scarf always streams cleanly back/slightly down behind the shoulders
      // (never flipping upward over the rider's head at dash speed).
      const lift = grounded
        ? 0.85
        : Math.max(0.06, 0.36 - Math.min(0.24, speedNorm * 0.18) - (dashing ? 0.05 : 0) + Math.max(-0.12, Math.min(0.14, vy * 0.012)));
      const waveAmp = grounded ? 0.025 : 0.05 + speedNorm * 0.08 + (dashing ? 0.03 : 0);
      const swayAmp = grounded ? 0.02 : 0.035 + speedNorm * 0.06;
      for (let i = 1; i <= 4; i++) {
        const w = Math.sin(phase * 1.25 - i * 0.95);
        const w2 = Math.cos(phase * 0.95 - i * 0.85);
        const segScale = 0.55 + i * 0.20;
        const rx = (i === 1 ? lift : (grounded ? 0.10 : 0.045)) + w * waveAmp * segScale;
        const ry = -bank * (0.16 + i * 0.045) + w2 * swayAmp * segScale;
        const rz = -bank * 0.07 + w * 0.04 * segScale;
        sBones[i].rotation.set(rx, ry, rz);
      }
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    broomSkel.dispose();
    scarfSkel.dispose();
    releaseBroomResources();
    releaseScarfGeo(scarfGeoRef.key);
    releaseScarfMat();
  }

  return { group, setLook, update, dispose };
}
