// Handcrafted wooden flying broom & articulated flowing wind scarf (src/fly).
// Procedural Three.js geometry (zero external assets, zero fetch when broom is off):
//   - Broom: 2 draw calls for every wood and glow tier (matte wood + bristles + leather grip/seat,
//     metallic hammered bands, prow cap & folding stirrups), 2-bone skeleton so the
//     bristle tail flexes organically in climbs, dives, turns, and dash speed.
//   - Six Nevada woods (pine, aspen, juniper, sage, mahogany, bristlecone) built lazily on first sight
//     and ref-counted across local and remote flyers.
//   - Glow tiers 1..3 (+4, +7, +9) use shared per-(wood, tier) materials with a shader patch chained
//     cleanly before patchCharacterNightMaterial (0 extra draw calls).
import * as THREE from 'three';
import { SkinnedBuilder, geometryFromTemplate, shadeHex, mixHex } from '../avatar/geo.js';
import { patchCharacterNightMaterial } from '../avatar/nightMat.js';
import { BANNERS, NO_BANNER } from '../../shared/protocol.js';
import { PALETTE } from '../atmosphere/palette.js';
import { cleanSkin, glowTier, STARTER_WOOD } from '../../shared/broom.js';
import { WOOD_LOOKS, GLOW_TIERS } from '../broom/woods-look.js';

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

// Shared time uniform driving the subtle bristle glow shimmer at tiers 1..3
const BROOM_GLOW_TIME = { value: 0 };
let lastGlowWallMs = -1;

function addTorus(builder, radius, tube, boneIndex, colorTag, pos, rot = null, scale = null, radialSegs = 6, tubularSegs = 12) {
  return builder.addTransformed(new THREE.TorusGeometry(radius, tube, radialSegs, tubularSegs), boneIndex, colorTag, pos, rot, scale);
}

// ============================================================================
// Per-wood procedural broom geometry builders (each stays on exact BROOM_METRICS)
// ============================================================================

/** Exact starter Ponderosa Pine geometry (kept identical to the original broom). */
function buildPineGeometry(matteB, metalB) {
  // 1. Long, boldly proportioned hand-turned honey-oak racing shaft (-2.18 m prow to +0.64 m waist).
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
}

/** Shared rider-contact hardware (leather grip wrap, saddle bolster, stirrups) so every wood fits BROOM_METRICS. */
function addRiderAnchorHardware(matteB, metalB) {
  // Stitched hand grip wrap along z = -0.68..-0.28
  matteB.addTube([0, 0.909, -0.68], [0, 0.841, -0.28], 0.048, 0.046, B_SHAFT, 'leather', 10);
  addTorus(metalB, 0.049, 0.0085, B_SHAFT, 'brassBright', [0, 0.909, -0.68], [0.17, 0, 0], null, 6, 12);
  addTorus(metalB, 0.051, 0.0085, B_SHAFT, 'brassBright', [0, 0.841, -0.28], [0.17, 0, 0], null, 6, 12);
  for (let i = 0; i < 5; i++) {
    const t = (i + 0.5) / 5;
    const gz = -0.66 + t * 0.36;
    const gy = 0.905 - t * 0.061;
    addTorus(matteB, 0.049, 0.0055, B_SHAFT, 'leatherDark', [0, gy, gz], [0.17, 0, 0], null, 5, 10);
  }
  // Leather saddle bolster
  matteB.addCapsule(0.056, 0.25, B_SHAFT, 'leather', [0, 0.778, 0.08], [Math.PI * 0.5 + 0.16, 0, 0], [1.26, 1.0, 0.68], 8);
  matteB.addCapsule(0.044, 0.16, B_SHAFT, 'leatherLight', [0, 0.790, 0.06], [Math.PI * 0.5 + 0.16, 0, 0], [1.08, 1.0, 0.52], 7);
  addTorus(metalB, 0.046, 0.008, B_SHAFT, 'brass', [0, 0.742, 0.24], [0.12, 0, 0], null, 6, 12);

  // Folding footrest stirrups at exact BROOM_METRICS peg coordinates
  for (const side of [-1, 1]) {
    const top = [side * 0.028, 0.795, -0.06];
    const mid = [side * 0.165, 0.585, -0.04];
    const peg = [side * BROOM_METRICS.stirrupX, BROOM_METRICS.stirrupY, BROOM_METRICS.stirrupZ];
    metalB.addTube(top, mid, 0.011, 0.013, B_SHAFT, 'bronze', 6);
    metalB.addTube(mid, peg, 0.010, 0.011, B_SHAFT, 'bronze', 6);
    metalB.addCylinder(0.014, 0.014, 0.105, B_SHAFT, 'brassBright', [side * (BROOM_METRICS.stirrupX + 0.022), BROOM_METRICS.stirrupY, BROOM_METRICS.stirrupZ], [0, 0, Math.PI * 0.5], null, 8);
    metalB.addSphere(0.016, B_SHAFT, 'brass', [side * (BROOM_METRICS.stirrupX + 0.074), BROOM_METRICS.stirrupY, BROOM_METRICS.stirrupZ], null, 6, 5);
  }
}

/** Quaking Aspen: chalk-white slender bark with bold dark "eye" knots, silver bands, wide golden-leaf bristles. */
function buildAspenGeometry(matteB, metalB) {
  const shaftPts = [
    [0, 1.242, -2.24, 0.029],
    [0, 1.112, -1.72, 0.035],
    [0, 1.002, -1.20, 0.039],
    [0, 0.915, -0.72, 0.043],
    [0, 0.845, -0.30, 0.045],
    [0, 0.765, 0.08, 0.046],
    [0, 0.725, 0.42, 0.039],
    [0, 0.715, 0.64, 0.045],
  ];
  const tags = ['woodLight', 'woodWarm', 'wood', 'woodWarm', 'wood', 'woodWarm', 'woodLight'];
  for (let i = 0; i < shaftPts.length - 1; i++) {
    const a = shaftPts[i];
    const b = shaftPts[i + 1];
    matteB.addTube([a[0], a[1], a[2]], [b[0], b[1], b[2]], b[3], a[3], B_SHAFT, tags[i], 10);
  }

  // Signature detail: dark charcoal almond "eye" knots hugging the flanks & crown of the chalk-white bark
  const eyeKnots = [
    [-1.96, 1.174, 0.032, 1, 0.010],
    [-1.66, 1.100, 0.036, -1, -0.008],
    [-1.40, 1.044, 0.038, 1, 0.012],
    [-1.08, 0.980, 0.041, -1, 0.006],
    [-0.86, 0.941, 0.043, 1, -0.006],
    [0.36, 0.732, 0.040, 1, 0.009],
    [0.50, 0.721, 0.042, -1, 0.006],
  ];
  for (let i = 0; i < eyeKnots.length; i++) {
    const [kz, ky, kr, side, dy] = eyeKnots[i];
    // Almond-shaped dark "eye" knot on both left & right sides (staggered slightly in height)
    matteB.addSphere(0.022, B_SHAFT, 'knot', [side * (kr * 0.72), ky + dy, kz], [0.58, 0.48, 1.55], 7, 6);
    matteB.addSphere(0.017, B_SHAFT, 'knot', [-side * (kr * 0.76), ky - dy * 0.6, kz - 0.05], [0.52, 0.42, 1.25], 6, 5);
    // Subtle dark lenticel brow above every second eye
    if (i % 2 === 0) {
      matteB.addSphere(0.016, B_SHAFT, 'knot', [0, ky + kr * 0.80, kz + 0.02], [1.25, 0.36, 0.72], 6, 5);
    }
  }

  // Sleek brushed-silver needle prow cap & twin slender fore-shaft rings
  metalB.addSphere(0.031, B_SHAFT, 'brassBright', [0, 1.260, -2.305], [0.92, 0.92, 2.35], 8, 7);
  metalB.addCylinder(0.029, 0.034, 0.140, B_SHAFT, 'brass', [0, 1.224, -2.165], [Math.PI * 0.5 + 0.25, 0, 0], null, 10);
  addTorus(metalB, 0.036, 0.008, B_SHAFT, 'brassBright', [0, 1.202, -2.085], [0.25, 0, 0], null, 6, 12);
  addTorus(metalB, 0.038, 0.0075, B_SHAFT, 'brassBright', [0, 1.112, -1.72], [0.24, 0, 0], null, 6, 12);
  addTorus(metalB, 0.042, 0.0075, B_SHAFT, 'brass', [0, 1.002, -1.20], [0.20, 0, 0], null, 6, 12);

  addRiderAnchorHardware(matteB, metalB);

  // Silver waist ferrules
  metalB.addCylinder(0.056, 0.045, 0.072, B_TAIL, 'brass', [0, 0.713, 0.655], [Math.PI * 0.5 + 0.05, 0, 0], null, 12);
  addTorus(metalB, 0.052, 0.0085, B_TAIL, 'brassBright', [0, 0.715, 0.625], [0.05, 0, 0], null, 6, 12);
  addTorus(metalB, 0.060, 0.0085, B_TAIL, 'brassBright', [0, 0.710, 0.692], [0.05, 0, 0], null, 6, 12);
  addTorus(metalB, 0.098, 0.009, B_TAIL, 'brassBright', [0, 0.699, 0.778], [0.05, 0, 0], null, 6, 12);
  matteB.addCylinder(0.086, 0.058, 0.072, B_TAIL, 'leatherDark', [0, 0.705, 0.732], [Math.PI * 0.5 + 0.05, 0, 0], null, 10);

  // Wide flared golden-leaf autumn bristle plume
  const coreRings = [
    [0.68, 0.710, 0.056],
    [0.86, 0.698, 0.162],
    [1.14, 0.684, 0.202],
    [1.42, 0.673, 0.148],
    [1.64, 0.665, 0.046],
  ];
  for (let i = 0; i < coreRings.length - 1; i++) {
    const [z0, y0, r0] = coreRings[i];
    const [z1, y1, r1] = coreRings[i + 1];
    const tag = i === 0 ? 'twigDark' : i === 1 ? 'twigMid' : i === 2 ? 'twigWarm' : 'twigTip';
    matteB.addTube([0, y0, z0], [0, y1, z1], r1, r0, B_TAIL, tag, 10);
  }

  const twigTags = ['twigLight', 'twigWarm', 'twigMid', 'twigTip'];
  for (let i = 0; i < 20; i++) {
    const ang = (i / 20) * Math.PI * 2 + (i % 2) * 0.06;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const rWaist = 0.054;
    const rMid = 0.206 + (i % 3) * 0.018;
    const rEnd = 0.120 + (i % 2) * 0.032;
    const len = 1.54 + (i % 4) * 0.040;
    const p0 = [ca * rWaist, 0.712 + sa * rWaist, 0.68];
    const p1 = [ca * rMid, 0.685 + sa * rMid * 0.88, 1.12];
    const p2 = [ca * rEnd, 0.666 + sa * rEnd * 0.84, len];
    const tag = twigTags[i % twigTags.length];
    matteB.addTube(p0, p1, 0.023, 0.016, B_TAIL, tag, 5);
    matteB.addTube(p1, p2, 0.008, 0.023, B_TAIL, i % 2 === 0 ? 'twigTip' : tag, 5);
    // Quaking golden aspen leaf blades fluttering along every second outer frond
    if (i % 2 === 0) {
      matteB.addTransformed(
        new THREE.SphereGeometry(0.036, 6, 5),
        B_TAIL,
        i % 4 === 0 ? 'leaf' : 'twigTip',
        [ca * (rMid + 0.018), 0.686 + sa * (rMid * 0.88 + 0.012), 1.16 + (i % 3) * 0.11],
        [0.25, ang, 0.3],
        [1.15, 0.24, 1.45],
      );
    }
  }
}

/** Utah Juniper: red-brown shaggy bark strips, grey-green layered evergreen boughs, blue-grey berry beads at binding. */
function buildJuniperGeometry(matteB, metalB) {
  const shaftPts = [
    [0, 1.195, -2.14, 0.035],
    [0, 1.084, -1.66, 0.041],
    [0, 0.988, -1.18, 0.044],
    [0, 0.915, -0.72, 0.046],
    [0, 0.845, -0.30, 0.047],
    [0, 0.765, 0.08, 0.048],
    [0, 0.725, 0.42, 0.043],
    [0, 0.715, 0.64, 0.048],
  ];
  for (let i = 0; i < shaftPts.length - 1; i++) {
    const a = shaftPts[i];
    const b = shaftPts[i + 1];
    const tag = i % 2 === 0 ? 'woodWarm' : 'wood';
    matteB.addTube([a[0], a[1], a[2]], [b[0], b[1], b[2]], b[3], a[3], B_SHAFT, tag, 9);
  }

  // Shaggy peeling fibrous red-brown bark strips along the fore-shaft & waist
  const barkStrips = [
    [-2.00, 1.160, -1.62, 1.074, 0.041, 0.25, 'barkStrip'],
    [-1.88, 1.132, -1.46, 1.044, 0.043, 2.35, 'woodDark'],
    [-1.70, 1.092, -1.26, 1.004, 0.045, 4.10, 'woodLight'],
    [-1.50, 1.050, -1.04, 0.964, 0.046, 1.15, 'woodLight'],
    [-1.24, 0.999, -0.82, 0.930, 0.047, 3.25, 'barkStrip'],
    [-1.12, 0.978, -0.76, 0.922, 0.047, 5.40, 'woodDark'],
    [0.26, 0.742, 0.56, 0.718, 0.046, 0.70, 'barkStrip'],
    [0.30, 0.738, 0.58, 0.718, 0.046, 3.70, 'woodLight'],
  ];
  for (const [z0, y0, z1, y1, r, ang, tag] of barkStrips) {
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const ca2 = Math.cos(ang + 0.16);
    const sa2 = Math.sin(ang + 0.16);
    matteB.addTube(
      [ca * r, y0 + sa * r, z0],
      [ca2 * (r + 0.012), y1 + sa2 * (r + 0.012), z1],
      0.014, 0.018, B_SHAFT, tag, 5,
    );
  }

  // Hammered weathered-copper prow cap & broad fore-rings
  metalB.addSphere(0.039, B_SHAFT, 'brassBright', [0, 1.206, -2.185], [1.05, 1.05, 1.65], 8, 7);
  metalB.addCylinder(0.036, 0.041, 0.135, B_SHAFT, 'brass', [0, 1.178, -2.065], [Math.PI * 0.5 + 0.23, 0, 0], null, 10);
  addTorus(metalB, 0.043, 0.011, B_SHAFT, 'brassBright', [0, 1.158, -1.985], [0.23, 0, 0], null, 6, 12);
  addTorus(metalB, 0.046, 0.010, B_SHAFT, 'brass', [0, 1.052, -1.52], [0.21, 0, 0], null, 6, 12);
  addTorus(metalB, 0.048, 0.009, B_SHAFT, 'brass', [0, 0.960, -1.04], [0.18, 0, 0], null, 6, 12);

  addRiderAnchorHardware(matteB, metalB);

  // Hammered copper tail binding ferrules
  metalB.addCylinder(0.059, 0.047, 0.076, B_TAIL, 'brass', [0, 0.713, 0.656], [Math.PI * 0.5 + 0.05, 0, 0], null, 12);
  addTorus(metalB, 0.054, 0.010, B_TAIL, 'brassBright', [0, 0.715, 0.625], [0.05, 0, 0], null, 6, 12);
  addTorus(metalB, 0.064, 0.010, B_TAIL, 'brassBright', [0, 0.710, 0.695], [0.05, 0, 0], null, 6, 12);
  addTorus(metalB, 0.095, 0.010, B_TAIL, 'brassBright', [0, 0.700, 0.776], [0.05, 0, 0], null, 6, 12);
  matteB.addCylinder(0.086, 0.060, 0.072, B_TAIL, 'leatherDark', [0, 0.705, 0.734], [Math.PI * 0.5 + 0.05, 0, 0], null, 10);

  // Signature detail: plump frosted blue-grey juniper berry beads clustered proudly around the binding collar
  const berryCount = 10;
  for (let i = 0; i < berryCount; i++) {
    const ang = (i / berryCount) * Math.PI * 2 + 0.15;
    const br = 0.104 + (i % 2) * 0.016;
    const bz = 0.740 + (i % 3) * 0.028;
    const rSphere = i % 2 === 0 ? 0.032 : 0.026;
    matteB.addSphere(rSphere, B_TAIL, i % 2 === 0 ? 'berryLight' : 'berry', [Math.cos(ang) * br, 0.704 + Math.sin(ang) * br, bz], null, 7, 6);
  }

  // Layered grey-green evergreen juniper bough skirt (staggered shingled tiers)
  const coreRings = [
    [0.68, 0.710, 0.060],
    [0.86, 0.698, 0.160],
    [1.12, 0.684, 0.188],
    [1.36, 0.674, 0.132],
    [1.49, 0.668, 0.044],
  ];
  for (let i = 0; i < coreRings.length - 1; i++) {
    const [z0, y0, r0] = coreRings[i];
    const [z1, y1, r1] = coreRings[i + 1];
    const tag = i === 0 ? 'twigDark' : i === 1 ? 'twigMid' : i === 2 ? 'twigWarm' : 'twigTip';
    matteB.addTube([0, y0, z0], [0, y1, z1], r1, r0, B_TAIL, tag, 10);
  }

  const twigTags = ['twigLight', 'twigWarm', 'twigMid', 'twigTip'];
  for (let i = 0; i < 14; i++) {
    const ang = (i / 14) * Math.PI * 2 + (i % 2) * 0.12;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const rWaist = 0.056;
    const rMid = 0.186 + (i % 3) * 0.018;
    const rEnd = 0.104 + (i % 2) * 0.030;
    const len = 1.40 + (i % 3) * 0.052;
    const p0 = [ca * rWaist, 0.710 + sa * rWaist, 0.69];
    const p1 = [ca * rMid, 0.686 + sa * rMid * 0.92, 1.06];
    const p2 = [ca * rEnd, 0.671 + sa * rEnd * 0.88, len];
    const tag = twigTags[i % twigTags.length];
    matteB.addTube(p0, p1, 0.032, 0.022, B_TAIL, tag, 5);
    matteB.addTube(p1, p2, 0.012, 0.031, B_TAIL, i % 2 === 0 ? 'twigTip' : tag, 5);
    // Outer shingled bough skirt tuft for distinct stepped conifer-bough silhouette
    if (i % 2 === 0) {
      const ang2 = ang + 0.14;
      const rSkirt = 0.214;
      matteB.addTube(
        [Math.cos(ang2) * 0.072, 0.704 + Math.sin(ang2) * 0.072, 0.76],
        [Math.cos(ang2) * rSkirt, 0.688 + Math.sin(ang2) * rSkirt * 0.92, 1.15],
        0.018, 0.026, B_TAIL, 'twigLight', 5,
      );
    }
  }
}

/** Big Sagebrush: gnarled, organically twisted silver-grey stem with a natural split forked prow and airy wispy sage bristles. */
function buildSageGeometry(matteB, metalB) {
  // Rider contact zone (z = -0.72..+0.64) stays centered on x = 0; fore-shaft snakes visibly in BOTH X and Y
  const shaftPts = [
    [0.042, 1.215, -1.94, 0.031],
    [-0.056, 1.045, -1.52, 0.036],
    [0.048, 1.028, -1.10, 0.040],
    [0, 0.915, -0.72, 0.044],
    [0, 0.845, -0.30, 0.045],
    [0, 0.765, 0.08, 0.046],
    [0, 0.725, 0.42, 0.039],
    [0, 0.715, 0.64, 0.045],
  ];
  for (let i = 0; i < shaftPts.length - 1; i++) {
    const a = shaftPts[i];
    const b = shaftPts[i + 1];
    const tag = i === 0 ? 'woodLight' : i % 2 === 0 ? 'woodWarm' : 'wood';
    matteB.addTube([a[0], a[1], a[2]], [b[0], b[1], b[2]], b[3], a[3], B_SHAFT, tag, 8);
  }

  // Signature detail: natural split forked desert-sage prow + gnarled woody burls along the crooked stem
  matteB.addTube([0.042, 1.215, -1.94], [-0.034, 1.330, -2.29], 0.013, 0.025, B_SHAFT, 'woodLight', 7);
  matteB.addTube([0.042, 1.215, -1.94], [0.122, 1.152, -2.21], 0.011, 0.021, B_SHAFT, 'woodWarm', 7);
  // Gnarled woody burls at the bends
  matteB.addSphere(0.048, B_SHAFT, 'knot', [0.056, 1.032, -1.10], [1.15, 0.95, 1.25], 7, 6);
  matteB.addSphere(0.044, B_SHAFT, 'woodDark', [-0.064, 1.044, -1.52], [1.12, 0.92, 1.24], 7, 6);
  matteB.addSphere(0.038, B_SHAFT, 'knot', [0.044, 1.216, -1.93], [1.10, 1.05, 1.18], 7, 6);

  // Tarnished pewter strap bands wrapping the gnarled bends & fork collar
  addTorus(metalB, 0.036, 0.0085, B_SHAFT, 'brassBright', [0.042, 1.215, -1.92], [0.22, -0.18, 0], null, 6, 12);
  addTorus(metalB, 0.041, 0.008, B_SHAFT, 'brass', [-0.050, 1.045, -1.50], [0.22, 0.16, 0], null, 6, 12);
  addTorus(metalB, 0.044, 0.008, B_SHAFT, 'brass', [0.042, 1.026, -1.08], [0.20, -0.14, 0], null, 6, 12);

  addRiderAnchorHardware(matteB, metalB);

  // Pewter binding bands at tail waist
  metalB.addCylinder(0.054, 0.044, 0.070, B_TAIL, 'brass', [0, 0.713, 0.655], [Math.PI * 0.5 + 0.05, 0, 0], null, 12);
  addTorus(metalB, 0.050, 0.0085, B_TAIL, 'brassBright', [0, 0.715, 0.625], [0.05, 0, 0], null, 6, 12);
  addTorus(metalB, 0.058, 0.0085, B_TAIL, 'brassBright', [0, 0.710, 0.692], [0.05, 0, 0], null, 6, 12);
  addTorus(metalB, 0.086, 0.0085, B_TAIL, 'brassBright', [0, 0.700, 0.770], [0.05, 0, 0], null, 6, 12);
  matteB.addCylinder(0.076, 0.056, 0.068, B_TAIL, 'leatherDark', [0, 0.705, 0.730], [Math.PI * 0.5 + 0.05, 0, 0], null, 10);

  // Airy, long, wispy pale sage-green bristles (slimmer inner core + wide-splayed separated tendrils)
  const coreRings = [
    [0.68, 0.710, 0.052],
    [0.88, 0.696, 0.106],
    [1.18, 0.680, 0.118],
    [1.48, 0.670, 0.072],
    [1.68, 0.665, 0.020],
  ];
  for (let i = 0; i < coreRings.length - 1; i++) {
    const [z0, y0, r0] = coreRings[i];
    const [z1, y1, r1] = coreRings[i + 1];
    const tag = i === 0 ? 'twigDark' : i === 1 ? 'twigMid' : i === 2 ? 'twigWarm' : 'twigTip';
    matteB.addTube([0, y0, z0], [0, y1, z1], r1, r0, B_TAIL, tag, 9);
  }

  const twigTags = ['twigLight', 'twigWarm', 'twigMid', 'twigTip'];
  for (let i = 0; i < 16; i++) {
    const ang = (i / 16) * Math.PI * 2 + (i % 2) * 0.14;
    const twist = (i % 2 === 0 ? 1 : -1) * 0.16;
    const ca0 = Math.cos(ang);
    const sa0 = Math.sin(ang);
    const ca1 = Math.cos(ang + twist * 0.5);
    const sa1 = Math.sin(ang + twist * 0.5);
    const ca2 = Math.cos(ang + twist);
    const sa2 = Math.sin(ang + twist);
    const rWaist = 0.050;
    const rMid = 0.145 + (i % 3) * 0.018;
    const rEnd = 0.132 + (i % 3) * 0.032; // wide airy windswept splay
    const len = 1.60 + (i % 4) * 0.048;
    const p0 = [ca0 * rWaist, 0.711 + sa0 * rWaist, 0.68];
    const p1 = [ca1 * rMid, 0.685 + sa1 * rMid * 0.90, 1.15];
    const p2 = [ca2 * rEnd, 0.666 + sa2 * rEnd * 0.88, len];
    const tag = twigTags[i % twigTags.length];
    matteB.addTube(p0, p1, 0.016, 0.013, B_TAIL, tag, 5);
    matteB.addTube(p1, p2, 0.005, 0.016, B_TAIL, i % 2 === 0 ? 'twigTip' : tag, 5);
  }
}

/** Curl-leaf Mountain Mahogany: very dark red-brown heavy heartwood, dark bronze riveted collar & spear prow, short stiff cropped bristles. */
function buildMahoganyGeometry(matteB, metalB) {
  const shaftPts = [
    [0, 1.198, -2.14, 0.036],
    [0, 1.084, -1.66, 0.042],
    [0, 0.988, -1.18, 0.046],
    [0, 0.915, -0.72, 0.046],
    [0, 0.845, -0.30, 0.047],
    [0, 0.765, 0.08, 0.048],
    [0, 0.725, 0.42, 0.045],
    [0, 0.715, 0.64, 0.050],
  ];
  for (let i = 0; i < shaftPts.length - 1; i++) {
    const a = shaftPts[i];
    const b = shaftPts[i + 1];
    const tag = i === 0 ? 'woodLight' : i % 2 === 0 ? 'woodWarm' : 'wood';
    matteB.addTube([a[0], a[1], a[2]], [b[0], b[1], b[2]], b[3], a[3], B_SHAFT, tag, 10);
  }

  // Faceted dark-bronze spear prow & heavy twin-flange bands
  metalB.addCylinder(0.004, 0.042, 0.220, B_SHAFT, 'brassBright', [0, 1.224, -2.235], [Math.PI * 0.5 + 0.24, 0, 0], null, 6);
  metalB.addCylinder(0.039, 0.043, 0.140, B_SHAFT, 'brass', [0, 1.185, -2.070], [Math.PI * 0.5 + 0.24, 0, 0], null, 8);
  addTorus(metalB, 0.046, 0.012, B_SHAFT, 'brassBright', [0, 1.164, -1.985], [0.24, 0, 0], null, 6, 12);
  addTorus(metalB, 0.047, 0.011, B_SHAFT, 'brassBright', [0, 1.064, -1.56], [0.22, 0, 0], null, 6, 12);
  addTorus(metalB, 0.050, 0.011, B_SHAFT, 'brass', [0, 0.978, -1.12], [0.19, 0, 0], null, 6, 12);

  addRiderAnchorHardware(matteB, metalB);

  // Signature detail: heavy wide riveted dark-bronze cuff ferrule binding the short stiff brush
  metalB.addCylinder(0.088, 0.052, 0.145, B_TAIL, 'brass', [0, 0.708, 0.702], [Math.PI * 0.5 + 0.05, 0, 0], null, 12);
  addTorus(metalB, 0.056, 0.011, B_TAIL, 'brassBright', [0, 0.715, 0.632], [0.05, 0, 0], null, 6, 12);
  addTorus(metalB, 0.074, 0.011, B_TAIL, 'brassBright', [0, 0.708, 0.706], [0.05, 0, 0], null, 6, 12);
  addTorus(metalB, 0.096, 0.012, B_TAIL, 'brassBright', [0, 0.701, 0.778], [0.05, 0, 0], null, 6, 12);
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    metalB.addSphere(0.012, B_TAIL, 'brassBright', [Math.cos(ang) * 0.084, 0.705 + Math.sin(ang) * 0.084, 0.742], null, 6, 5);
  }

  // Short, dense, stiff, bluntly cropped dark bristle block (z = 0.70..1.24 m — noticeably compact!)
  const coreRings = [
    [0.72, 0.707, 0.072],
    [0.88, 0.698, 0.126],
    [1.06, 0.690, 0.142],
    [1.22, 0.683, 0.128],
  ];
  for (let i = 0; i < coreRings.length - 1; i++) {
    const [z0, y0, r0] = coreRings[i];
    const [z1, y1, r1] = coreRings[i + 1];
    const tag = i === 0 ? 'twigDark' : i === 1 ? 'twigMid' : 'twigWarm';
    matteB.addTube([0, y0, z0], [0, y1, z1], r1, r0, B_TAIL, tag, 10);
  }
  // Clean flat cropped end-cap so the brush reads squarely cut from behind
  matteB.addCylinder(0.126, 0.128, 0.024, B_TAIL, 'twigDark', [0, 0.683, 1.224], [Math.PI * 0.5 + 0.04, 0, 0], null, 10);

  const twigTags = ['twigMid', 'twigWarm', 'twigLight', 'twigTip'];
  for (let i = 0; i < 22; i++) {
    const ang = (i / 22) * Math.PI * 2 + (i % 2) * 0.04;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const rWaist = 0.068;
    const rMid = 0.144 + (i % 2) * 0.010;
    const rEnd = 0.132 + (i % 2) * 0.012;
    const len = 1.215 + (i % 3) * 0.014;
    const p0 = [ca * rWaist, 0.707 + sa * rWaist, 0.73];
    const p1 = [ca * rMid, 0.693 + sa * rMid * 0.94, 1.00];
    const p2 = [ca * rEnd, 0.683 + sa * rEnd * 0.92, len];
    const tag = twigTags[i % twigTags.length];
    matteB.addTube(p0, p1, 0.022, 0.018, B_TAIL, tag, 5);
    // Blunt stiff cropped ends (thick tip radius 0.013 instead of wispy needlepoint)
    matteB.addTube(p1, p2, 0.013, 0.022, B_TAIL, i % 2 === 0 ? 'twigTip' : tag, 5);
  }
}

/** Great Basin Bristlecone Pine (rare): pale gold weathered wood with raised spiral grain, wind-swept crescent prow, dense bottle-brush bristles. */
function buildBristleconeGeometry(matteB, metalB) {
  const shaftPts = [
    [0, 1.220, -2.14, 0.035],
    [0, 1.096, -1.66, 0.040],
    [0, 0.992, -1.18, 0.044],
    [0, 0.915, -0.72, 0.045],
    [0, 0.845, -0.30, 0.046],
    [0, 0.765, 0.08, 0.047],
    [0, 0.725, 0.42, 0.042],
    [0, 0.715, 0.64, 0.048],
  ];
  for (let i = 0; i < shaftPts.length - 1; i++) {
    const a = shaftPts[i];
    const b = shaftPts[i + 1];
    const tag = i <= 1 ? 'woodLight' : i % 2 === 0 ? 'woodWarm' : 'wood';
    matteB.addTube([a[0], a[1], a[2]], [b[0], b[1], b[2]], b[3], a[3], B_SHAFT, tag, 10);
  }

  // Signature detail #1: sculptural raised helical spiral-grain ridges winding along the pale-gold fore-shaft and rear shaft
  const interpFore = (u) => {
    // u = 0 at grip (-0.74), u = 1 at prow neck (-2.08)
    const z = -0.74 - u * 1.34;
    const y = 0.918 + u * 0.286 + Math.sin(u * Math.PI) * 0.012;
    const r = 0.046 - u * 0.010;
    return [y, z, r];
  };
  const spiralSteps = 18;
  for (let strand = 0; strand < 2; strand++) {
    const phase0 = strand * Math.PI;
    const tag = strand === 0 ? 'spiralRidge' : 'spiralGroove';
    const tubeR = strand === 0 ? 0.0125 : 0.0095;
    for (let i = 0; i < spiralSteps; i++) {
      const u0 = i / spiralSteps;
      const u1 = (i + 1) / spiralSteps;
      const [y0, z0, r0] = interpFore(u0);
      const [y1, z1, r1] = interpFore(u1);
      const a0 = phase0 + u0 * Math.PI * 5.2;
      const a1 = phase0 + u1 * Math.PI * 5.2;
      matteB.addTube(
        [Math.cos(a0) * (r0 + 0.004), y0 + Math.sin(a0) * (r0 + 0.004), z0],
        [Math.cos(a1) * (r1 + 0.004), y1 + Math.sin(a1) * (r1 + 0.004), z1],
        tubeR, tubeR, B_SHAFT, tag, 5,
      );
    }
  }
  // Short rear spiral-grain accent behind saddle
  for (let i = 0; i < 6; i++) {
    const u0 = i / 6;
    const u1 = (i + 1) / 6;
    const z0 = 0.26 + u0 * 0.34;
    const z1 = 0.26 + u1 * 0.34;
    const y0 = 0.740 - u0 * 0.023;
    const y1 = 0.740 - u1 * 0.023;
    const a0 = u0 * Math.PI * 2.2;
    const a1 = u1 * Math.PI * 2.2;
    matteB.addTube(
      [Math.cos(a0) * 0.046, y0 + Math.sin(a0) * 0.046, z0],
      [Math.cos(a1) * 0.046, y1 + Math.sin(a1) * 0.046, z1],
      0.010, 0.010, B_SHAFT, i % 2 === 0 ? 'spiralRidge' : 'spiralGroove', 5,
    );
  }

  // Signature detail #2: wind-swept ancient timber crest prow framed by an ornate pale-electrum ring
  matteB.addTube([0, 1.220, -2.14], [0, 1.298, -2.28], 0.022, 0.032, B_SHAFT, 'woodLight', 8);
  matteB.addTube([0, 1.298, -2.28], [0, 1.385, -2.23], 0.008, 0.020, B_SHAFT, 'spiralRidge', 7);
  // Ornate electrum prow halo & double-banded collar
  addTorus(metalB, 0.068, 0.010, B_SHAFT, 'brassBright', [0, 1.292, -2.22], [0.22, Math.PI * 0.5, 0], [1.0, 1.15, 1.0], 6, 14);
  metalB.addSphere(0.022, B_SHAFT, 'brassBright', [0, 1.295, -2.285], [1.0, 1.0, 1.35], 7, 6);
  addTorus(metalB, 0.044, 0.010, B_SHAFT, 'brassBright', [0, 1.202, -2.08], [0.24, 0, 0], null, 6, 12);
  addTorus(metalB, 0.047, 0.009, B_SHAFT, 'brass', [0, 1.096, -1.66], [0.22, 0, 0], null, 6, 12);
  addTorus(metalB, 0.050, 0.009, B_SHAFT, 'brassBright', [0, 0.992, -1.18], [0.19, 0, 0], null, 6, 12);

  addRiderAnchorHardware(matteB, metalB);

  // Ornate electrum waist ferrules
  metalB.addCylinder(0.062, 0.048, 0.076, B_TAIL, 'brass', [0, 0.713, 0.656], [Math.PI * 0.5 + 0.05, 0, 0], null, 12);
  addTorus(metalB, 0.055, 0.010, B_TAIL, 'brassBright', [0, 0.715, 0.625], [0.05, 0, 0], null, 6, 12);
  addTorus(metalB, 0.066, 0.010, B_TAIL, 'brassBright', [0, 0.710, 0.694], [0.05, 0, 0], null, 6, 12);
  addTorus(metalB, 0.112, 0.011, B_TAIL, 'brassBright', [0, 0.700, 0.768], [0.05, 0, 0], null, 6, 12);
  matteB.addCylinder(0.098, 0.062, 0.070, B_TAIL, 'leatherDark', [0, 0.705, 0.730], [Math.PI * 0.5 + 0.05, 0, 0], null, 10);

  // Signature detail #3: short, ultra-dense plump cylindrical "bottle-brush" foxtail bristles (z = 0.70..1.40 m)
  const coreRings = [
    [0.70, 0.708, 0.076],
    [0.82, 0.701, 0.156],
    [1.04, 0.692, 0.172],
    [1.26, 0.684, 0.156],
    [1.37, 0.680, 0.092],
    [1.42, 0.678, 0.024],
  ];
  for (let i = 0; i < coreRings.length - 1; i++) {
    const [z0, y0, r0] = coreRings[i];
    const [z1, y1, r1] = coreRings[i + 1];
    const tag = i === 0 ? 'twigDark' : i <= 2 ? 'twigMid' : i === 3 ? 'twigWarm' : 'twigLight';
    matteB.addTube([0, y0, z0], [0, y1, z1], r1, r0, B_TAIL, tag, 10);
  }

  // Four tightly shingled helical whorls of backward-swept foxtail bottle-brush needle bundles (40 clusters + dome crown)
  const whorls = [
    { z0: 0.74, z1: 0.95, r0: 0.088, r1: 0.194, count: 10, offset: 0.00, tagA: 'twigMid', tagB: 'twigWarm' },
    { z0: 0.88, z1: 1.12, r0: 0.105, r1: 0.214, count: 10, offset: 0.31, tagA: 'twigWarm', tagB: 'twigLight' },
    { z0: 1.03, z1: 1.28, r0: 0.105, r1: 0.210, count: 10, offset: 0.15, tagA: 'twigLight', tagB: 'twigTip' },
    { z0: 1.18, z1: 1.38, r0: 0.090, r1: 0.180, count: 10, offset: 0.47, tagA: 'twigLight', tagB: 'twigTip' },
  ];
  for (const w of whorls) {
    for (let i = 0; i < w.count; i++) {
      const ang = (i / w.count) * Math.PI * 2 + w.offset;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const ca2 = Math.cos(ang + 0.14);
      const sa2 = Math.sin(ang + 0.14);
      const p0 = [ca * w.r0, 0.696 + sa * w.r0 * 0.94, w.z0];
      const p1 = [ca2 * w.r1, 0.688 + sa2 * w.r1 * 0.94, w.z1];
      matteB.addTube(p0, p1, 0.011, 0.025, B_TAIL, i % 2 === 0 ? w.tagB : w.tagA, 5);
    }
  }
  // Dense golden-tipped bottle-brush crown tuft closing the rounded cylinder end
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2 + 0.35;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    matteB.addTube(
      [ca * 0.055, 0.682 + sa * 0.055, 1.26],
      [ca * 0.118, 0.678 + sa * 0.118, 1.415],
      0.009, 0.022, B_TAIL, 'twigTip', 5,
    );
  }
}

const WOOD_BUILDERS = {
  pine: buildPineGeometry,
  aspen: buildAspenGeometry,
  juniper: buildJuniperGeometry,
  sage: buildSageGeometry,
  mahogany: buildMahoganyGeometry,
  bristlecone: buildBristleconeGeometry,
};

// ============================================================================
// Glow tier shader patch (tiers 1..3; tier 0 stays completely unpatched)
// ============================================================================

const BROOM_GLOW_VERT_INJECT = /* glsl */ `
#include <begin_vertex>
#ifdef USE_SKINNING
  vBroomTail = step( 0.5, float( skinIndex.x ) );
#else
  vBroomTail = 0.0;
#endif
vBroomPosY = position.y;
vBroomPosZ = position.z;
`;

const BROOM_GLOW_FRAG_INJECT = /* glsl */ `
#include <emissivemap_fragment>
{
  vec3 _gn = normalize( normal );
  vec3 _gv = normalize( vViewPosition );
  float _gndv = clamp( dot( _gn, _gv ), 0.0, 1.0 );
  float _gfres = pow( 1.0 - _gndv, 2.1 );
  float _gwave = 1.0 + ( sin( vBroomPosZ * 9.0 - uBroomGlowTime * 4.5 ) * 0.5 + 0.5 ) * uBroomGlowParamsB.z;
  if ( uBroomGlowMatKind > 0.5 ) {
    // Only shaft rings, prow cap, and binding ferrules glow (keep lower footrest stirrups natural metal)
    float _bandMask = smoothstep( 0.64, 0.72, vBroomPosY );
    float _mCore = smoothstep( 1.8, 3.0, uBroomGlowTier ) * ( 0.25 + 0.75 * _gfres );
    vec3 _mCol = mix( uBroomGlowColor, uBroomGlowCore, _mCore * 0.55 );
    float _mStr = ( uBroomGlowParamsA.w + uBroomGlowParamsB.x * _gfres ) * _bandMask * _gwave;
    totalEmissiveRadiance += _mCol * _mStr;
  } else {
    float _tail = smoothstep( 0.4, 0.6, vBroomTail );
    if ( _tail > 0.01 ) {
      // Keep leather binding collar and berry collar clear; ramp glow gracefully toward radiant bristle tips
      float _collarMask = smoothstep( 0.78, 0.90, vBroomPosZ );
      float _tipT = clamp( ( vBroomPosZ - 0.78 ) / max( 0.25, uBroomBristleEndZ - 0.78 ), 0.0, 1.0 );
      float _tipCurve = pow( _tipT, 1.45 );
      float _coreMix = clamp( _tipCurve * 0.48 + _gfres * 0.30, 0.0, 0.78 ) * smoothstep( 1.8, 3.0, uBroomGlowTier );
      vec3 _bCol = mix( uBroomGlowColor, uBroomGlowCore, _coreMix );
      float _bStr = mix( uBroomGlowParamsA.x, uBroomGlowParamsA.y, _tipCurve ) + uBroomGlowParamsA.z * _gfres * ( 0.35 + 0.65 * _tipT );
      totalEmissiveRadiance += _bCol * ( _bStr * _collarMask * _tail * _gwave );
    } else if ( uBroomGlowParamsB.y > 0.001 ) {
      // Subtle Fresnel edge sheen on fore-shaft & prow at tier 2/3 without washing out bark colour
      float _prowMask = smoothstep( -0.82, -1.72, vBroomPosZ );
      float _sStr = uBroomGlowParamsB.y * _gfres * ( 0.16 + 0.84 * _prowMask );
      vec3 _sCol = mix( uBroomGlowColor, uBroomGlowCore, 0.30 * _prowMask );
      totalEmissiveRadiance += _sCol * _sStr;
    }
  }
}
`;

function patchBroomGlowMaterial(mat, woodLook, tierSpec, isMetal) {
  const glowColor = new THREE.Color(woodLook.glow.color);
  const glowCore = new THREE.Color(woodLook.glow.core);
  const paramsA = new THREE.Vector4(tierSpec.bristleMid, tierSpec.bristleTip, tierSpec.bristleRim, tierSpec.metalBase);
  const paramsB = new THREE.Vector3(tierSpec.metalRim, tierSpec.shaftRim, tierSpec.waveAmp);
  const prevCompile = mat.onBeforeCompile;
  const prevCacheKey = typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey.bind(mat) : null;

  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uBroomGlowColor = { value: glowColor };
    shader.uniforms.uBroomGlowCore = { value: glowCore };
    shader.uniforms.uBroomGlowTier = { value: tierSpec.tier };
    shader.uniforms.uBroomGlowTime = BROOM_GLOW_TIME;
    shader.uniforms.uBroomGlowMatKind = { value: isMetal ? 1.0 : 0.0 };
    shader.uniforms.uBroomBristleEndZ = { value: woodLook.shape.bristleEndZ };
    shader.uniforms.uBroomGlowParamsA = { value: paramsA };
    shader.uniforms.uBroomGlowParamsB = { value: paramsB };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vBroomTail;\nvarying float vBroomPosY;\nvarying float vBroomPosZ;')
      .replace('#include <begin_vertex>', BROOM_GLOW_VERT_INJECT);

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying float vBroomTail;\nvarying float vBroomPosY;\nvarying float vBroomPosZ;\n' +
        'uniform vec3 uBroomGlowColor;\nuniform vec3 uBroomGlowCore;\nuniform float uBroomGlowTier;\n' +
        'uniform float uBroomGlowTime;\nuniform float uBroomGlowMatKind;\nuniform float uBroomBristleEndZ;\n' +
        'uniform vec4 uBroomGlowParamsA;\nuniform vec3 uBroomGlowParamsB;',
      )
      .replace('#include <emissivemap_fragment>', BROOM_GLOW_FRAG_INJECT);
  };
  mat.customProgramCacheKey = () => (prevCacheKey ? prevCacheKey() : '') + '|broomGlowV2';
  mat.userData.broomGlowTier = tierSpec.tier;
  mat.userData.broomGlowColor = woodLook.glow.color;
  mat.needsUpdate = true;
  return mat;
}

// ============================================================================
// Lazy, ref-counted GPU caches: per-wood geometries and per-(wood, tier) materials
// ============================================================================

const woodGeoCache = new Map(); // woodId -> { matteGeo, metalGeo, refs }
const broomMatCache = new Map(); // `${woodId}:${tier}` -> { matteMat, metalMat, refs }

function acquireWoodGeo(woodId) {
  const id = Object.prototype.hasOwnProperty.call(WOOD_LOOKS, woodId) ? woodId : STARTER_WOOD;
  let entry = woodGeoCache.get(id);
  if (!entry) {
    const look = WOOD_LOOKS[id];
    const matteB = new SkinnedBuilder();
    const metalB = new SkinnedBuilder();
    (WOOD_BUILDERS[id] || buildPineGeometry)(matteB, metalB);

    const matteGeo = matteB.build(look.colors);
    const metalGeo = metalB.build(look.colors);
    matteGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.85, -0.25), 2.45);
    metalGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.85, -0.25), 2.45);
    entry = { matteGeo, metalGeo, refs: 0 };
    woodGeoCache.set(id, entry);
  }
  entry.refs++;
  return entry;
}

function releaseWoodGeo(woodId) {
  const entry = woodGeoCache.get(woodId);
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  if (entry.refs === 0) {
    entry.matteGeo.dispose();
    entry.metalGeo.dispose();
    woodGeoCache.delete(woodId);
  }
}

function acquireBroomMats(woodId, tier) {
  const id = Object.prototype.hasOwnProperty.call(WOOD_LOOKS, woodId) ? woodId : STARTER_WOOD;
  const safeTier = tier >= 1 && tier <= 3 ? tier : 0;
  const key = `${id}:${safeTier}`;
  let entry = broomMatCache.get(key);
  if (!entry) {
    const look = WOOD_LOOKS[id];
    const mDef = look.materials.matte;
    const kDef = look.materials.metal;

    const matteMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: mDef.roughness,
      metalness: mDef.metalness,
      emissive: new THREE.Color(mDef.emissive),
      emissiveIntensity: mDef.emissiveIntensity,
    });
    const metalMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: kDef.roughness,
      metalness: kDef.metalness,
      emissive: new THREE.Color(kDef.emissive),
      emissiveIntensity: kDef.emissiveIntensity,
    });

    // Tier 0 keeps materials identical to today's broom (only night readability patch).
    // Tiers 1..3 chain our glow shader BEFORE patchCharacterNightMaterial so both execute cleanly.
    if (safeTier > 0) {
      const tierSpec = GLOW_TIERS[safeTier];
      patchBroomGlowMaterial(matteMat, look, tierSpec, false);
      patchBroomGlowMaterial(metalMat, look, tierSpec, true);
    }
    patchCharacterNightMaterial(matteMat);
    patchCharacterNightMaterial(metalMat);

    entry = { key, matteMat, metalMat, refs: 0 };
    broomMatCache.set(key, entry);
  }
  entry.refs++;
  return entry;
}

function releaseBroomMats(woodId, tier) {
  const key = `${woodId}:${tier}`;
  const entry = broomMatCache.get(key);
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  if (entry.refs === 0) {
    entry.matteMat.dispose();
    entry.metalMat.dispose();
    broomMatCache.delete(key);
  }
}

/** Inspection helper for tests to verify lazy creation, sharing, and clean disposal. */
export function getBroomCacheStats() {
  return {
    geometries: woodGeoCache.size,
    materials: broomMatCache.size,
    woodIds: [...woodGeoCache.keys()],
    materialKeys: [...broomMatCache.keys()],
  };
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
  addTorus(b, 0.118, 0.032, 0, 'main', [0, 0, 0], [Math.PI * 0.5 + 0.12, 0, 0], [1.06, 1.04, 0.82], 6, 14);
  addTorus(b, 0.122, 0.016, 0, 'stripe', [0, -0.016, 0.01], [Math.PI * 0.5 + 0.12, 0, 0], [1.07, 1.05, 0.72], 5, 14);

  const segLen = 0.21;
  for (let i = 0; i < 4; i++) {
    const bone = i + 1;
    const z0 = 0.09 + i * segLen;
    const w = 0.145 + i * 0.012;
    const tag = i % 2 === 0 ? 'main' : 'mainShade';
    b.addBox(w, 0.018, segLen + 0.016, bone, tag, [0.02, -0.015, z0 + segLen * 0.5]);
    b.addBox(w + 0.006, 0.021, 0.044, bone, 'stripe', [0.02, -0.015, z0 + segLen * 0.72]);
  }
  const tipZ = 0.09 + 4 * segLen + 0.035;
  for (let f = -2; f <= 2; f++) {
    b.addBox(0.016, 0.014, 0.075, 4, 'fringe', [0.02 + f * 0.036, -0.016, tipZ]);
  }
  scarfTemplate = b.buildTemplate();
  return scarfTemplate;
}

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
 * Create one animated broom visual instance (attached under an avatar Group or standalone scene).
 * `skin = { wood, level }` (normalized with cleanSkin). Omitting `skin` produces today's Ponderosa Pine +0 broom.
 */
export function createBroomVisual(look = null, skin = null) {
  const initial = cleanSkin(skin);
  let curWood = initial.wood;
  let curTier = glowTier(initial.level);

  const group = new THREE.Group();
  group.name = 'FlyingBroom';

  // ---- Broom skeleton (2 bones: shaft root + flexing tailbrush) ----
  const bShaft = new THREE.Bone();
  bShaft.position.set(0, 0, 0);
  const bTail = new THREE.Bone();
  bTail.position.set(0, BROOM_METRICS.tailPivotY, BROOM_METRICS.tailPivotZ);
  bShaft.add(bTail);
  const broomSkel = new THREE.Skeleton([bShaft, bTail]);

  let geoRes = acquireWoodGeo(curWood);
  let matRes = acquireBroomMats(curWood, curTier);

  const matteMesh = new THREE.SkinnedMesh(geoRes.matteGeo, matRes.matteMat);
  matteMesh.name = 'BroomWoodTwigs';
  matteMesh.castShadow = true;
  matteMesh.receiveShadow = true;
  matteMesh.frustumCulled = false;

  const metalMesh = new THREE.SkinnedMesh(geoRes.metalGeo, matRes.metalMat);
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
    // Keep scarf mesh hidden for all players and simulated students.
    scarfWrap.visible = false;
    void nextLook;
  }
  setLook(look);

  function setSkin(nextSkin) {
    if (disposed) return;
    const cleaned = cleanSkin(nextSkin);
    const nextWood = cleaned.wood;
    const nextTier = glowTier(cleaned.level);
    if (nextWood === curWood && nextTier === curTier) return;

    const prevWood = curWood;
    const prevTier = curTier;
    if (nextWood !== prevWood) {
      const nextGeo = acquireWoodGeo(nextWood);
      matteMesh.geometry = nextGeo.matteGeo;
      metalMesh.geometry = nextGeo.metalGeo;
      geoRes = nextGeo;
      releaseWoodGeo(prevWood);
    }
    const nextMats = acquireBroomMats(nextWood, nextTier);
    matteMesh.material = nextMats.matteMat;
    metalMesh.material = nextMats.metalMat;
    matRes = nextMats;
    releaseBroomMats(prevWood, prevTier);

    curWood = nextWood;
    curTier = nextTier;
  }

  function update(dt, state = {}) {
    if (disposed) return;
    const safeDt = Math.min(0.05, Math.max(0, Number(dt) || 0));
    const speed = Math.max(0, Number(state.speed) || 0);
    const vy = Number(state.vy) || 0;
    const bank = Number(state.bank) || 0;
    const grounded = Boolean(state.grounded);

    const speedNorm = Math.min(1.4, speed / 11.2);
    phase += safeDt * (3.8 + speedNorm * 10.5);

    // Advance shared glow shimmer clock cleanly once per frame (or pin to caller-provided time for repeatable stills)
    if (curTier > 0) {
      if (Number.isFinite(state.glowTime)) {
        BROOM_GLOW_TIME.value = state.glowTime;
      } else {
        const nowMs = typeof performance !== 'undefined' ? performance.now() : -1;
        if (nowMs < 0 || nowMs - lastGlowWallMs > 4) {
          BROOM_GLOW_TIME.value += safeDt;
          lastGlowWallMs = nowMs;
        }
      }
    }

    // Subtle buoyant hover bob on the broom + dynamic tailbrush flex in turns, climbs & speed
    const bob = grounded ? 0 : Math.sin(phase * 0.45) * (0.022 * Math.max(0.25, 1 - speedNorm * 0.6));
    broomWrap.position.y = bob;

    const flutter = grounded ? 0 : Math.sin(phase * 1.9) * (0.015 + speedNorm * 0.032);
    const tailPitch = grounded ? 0.04 : Math.max(-0.20, Math.min(0.22, -vy * 0.016 + flutter));
    const tailYaw = grounded ? 0 : Math.max(-0.22, Math.min(0.22, -bank * 0.24 + Math.cos(phase * 1.35) * 0.02 * speedNorm));
    bTail.rotation.set(tailPitch, tailYaw, -bank * 0.12);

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
    releaseWoodGeo(curWood);
    releaseBroomMats(curWood, curTier);
    releaseScarfGeo(scarfGeoRef.key);
    releaseScarfMat();
  }

  return { group, setLook, setSkin, update, dispose };
}
