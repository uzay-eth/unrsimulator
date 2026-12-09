// Handcrafted Broom Master workbench, six-wood display rack, and tall flying-broom signpost.
// Pure procedural vertex-colored geometry: strictly 3 draw calls (matte timber/bristles, forged metal/brass,
// and emissive lantern/emblem glass), under 3,000 triangles, zero texture files, zero lights, zero shadows.
import * as THREE from 'three';
import { WOODS } from '../../shared/broom.js';
import { WOOD_LOOKS } from './woods-look.js';
import { patchCharacterNightMaterial } from '../avatar/nightMat.js';
import { walkableY } from '../npc/graph.js';

const STALL_MAX_VIS_SQ = 175 * 175;
const STALL_CULL_RADIUS = 4.6;

// Reusable culling scratch (zero per-frame allocations)
const _frustum = new THREE.Frustum();
const _projScreen = new THREE.Matrix4();
const _sphere = new THREE.Sphere(new THREE.Vector3(), STALL_CULL_RADIUS);

/** Lightweight merged vertex-colored BufferGeometry builder (1 draw call per material group). */
class ColorGeoBuilder {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.col = [];
    this.idx = [];
    this.vCount = 0;
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this._n = new THREE.Vector3();
    this._nm = new THREE.Matrix3();
    this._c = new THREE.Color();
    this._e = new THREE.Euler();
    this._a = new THREE.Vector3();
    this._b = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this._dir = new THREE.Vector3();
  }

  add(geo, hex, pos, rot = null, scl = null, shadeAmp = 0.14) {
    const pAttr = geo.getAttribute('position');
    if (!pAttr) {
      geo.dispose();
      return this;
    }
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    const nAttr = geo.getAttribute('normal');

    this._p.set(pos[0], pos[1], pos[2]);
    if (rot) {
      this._e.set(rot[0], rot[1], rot[2]);
      this._q.setFromEuler(this._e);
    } else {
      this._q.identity();
    }
    if (scl) this._s.set(scl[0], scl[1], scl[2]);
    else this._s.set(1, 1, 1);

    this._m.compose(this._p, this._q, this._s);
    this._nm.getNormalMatrix(this._m);
    this._c.setHex(hex);
    const cr = this._c.r;
    const cg = this._c.g;
    const cb = this._c.b;
    const base = this.vCount;
    const shadeBase = 1 - shadeAmp * 0.65;

    for (let i = 0; i < pAttr.count; i++) {
      this._v.fromBufferAttribute(pAttr, i).applyMatrix4(this._m);
      this._n.fromBufferAttribute(nAttr, i).applyMatrix3(this._nm).normalize();
      const shade = shadeBase + shadeAmp * (this._n.y * 0.5 + 0.5);
      this.pos.push(this._v.x, this._v.y, this._v.z);
      this.nrm.push(this._n.x, this._n.y, this._n.z);
      this.col.push(
        Math.min(1, cr * shade),
        Math.min(1, cg * shade),
        Math.min(1, cb * shade),
      );
    }

    const gIdx = geo.getIndex();
    if (gIdx) {
      for (let i = 0; i < gIdx.count; i++) this.idx.push(base + gIdx.getX(i));
    } else {
      for (let i = 0; i < pAttr.count; i++) this.idx.push(base + i);
    }
    this.vCount += pAttr.count;
    geo.dispose();
    return this;
  }

  box(w, h, d, hex, pos, rot = null) {
    return this.add(new THREE.BoxGeometry(w, h, d), hex, pos, rot);
  }

  cyl(rTop, rBot, h, hex, pos, rot = null, segs = 6, openEnded = false) {
    return this.add(new THREE.CylinderGeometry(rTop, rBot, h, segs, 1, openEnded), hex, pos, rot);
  }

  cone(r, h, hex, pos, rot = null, segs = 5, openEnded = false) {
    return this.add(new THREE.ConeGeometry(r, h, segs, 1, openEnded), hex, pos, rot);
  }

  /** Add a tapered cylinder spanning from point `a` to point `b`. */
  tube(a, b, rA, rB, hex, segs = 6, openEnded = true) {
    this._a.set(a[0], a[1], a[2]);
    this._b.set(b[0], b[1], b[2]);
    this._dir.subVectors(this._b, this._a);
    const len = this._dir.length();
    if (len < 1e-5) return this;
    this._dir.multiplyScalar(1 / len);
    this._q.setFromUnitVectors(this._up, this._dir);
    this._e.setFromQuaternion(this._q);
    const mx = (a[0] + b[0]) * 0.5;
    const my = (a[1] + b[1]) * 0.5;
    const mz = (a[2] + b[2]) * 0.5;
    return this.cyl(rB, rA, len, hex, [mx, my, mz], [this._e.x, this._e.y, this._e.z], segs, openEnded);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** Transform a point inside a sub-assembly (origin + yaw around Y) into stall local space. */
function makeSubFrame(ox, oy, oz, yaw = 0) {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  return {
    pt(x, y, z) {
      return [ox + x * cy + z * sy, oy + y, oz - x * sy + z * cy];
    },
    yaw,
  };
}

function addWorkbench(matte, metal) {
  const bx = 0.68; // workbench center X (adjacent to the Master on +X)
  const bz = 0.0;
  const oakTopA = 0x9b6636;
  const oakTopB = 0x8e5c30;
  const oakTopC = 0x85542b;
  const oakEnd = 0x6f4320;
  const oakFrame = 0x643c1e;
  const oakShelf = 0x7a4c28;
  const ironDark = 0x3b424c;
  const steelBright = 0xc6cfd8;
  const brassWarm = 0xe0b44a;

  // Thick butcher-block tabletop (3 joined planks + dark breadboard end cleats)
  matte.box(1.50, 0.085, 0.235, oakTopA, [bx, 0.84, bz - 0.245]);
  matte.box(1.50, 0.085, 0.235, oakTopB, [bx, 0.84, bz]);
  matte.box(1.50, 0.085, 0.235, oakTopC, [bx, 0.84, bz + 0.245]);
  matte.box(0.085, 0.092, 0.74, oakEnd, [bx - 0.785, 0.84, bz]);
  matte.box(0.085, 0.092, 0.74, oakEnd, [bx + 0.785, 0.84, bz]);

  // Recessed aprons under the top
  matte.box(1.42, 0.095, 0.045, oakFrame, [bx, 0.75, bz - 0.30]);
  matte.box(1.42, 0.095, 0.045, oakFrame, [bx, 0.75, bz + 0.30]);

  // Four stout legs sunk -0.14 m below y=0 so they stay grounded on the Quad lawn slope
  const legXs = [bx - 0.70, bx + 0.70];
  const legZs = [bz - 0.29, bz + 0.29];
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < 2; j++) {
      matte.box(0.095, 0.96, 0.095, oakFrame, [legXs[i], 0.34, legZs[j]]);
    }
  }

  // Lower stretchers & slatted storage shelf
  matte.box(1.40, 0.065, 0.06, oakFrame, [bx, 0.22, bz - 0.29]);
  matte.box(1.40, 0.065, 0.06, oakFrame, [bx, 0.22, bz + 0.29]);
  matte.box(0.06, 0.065, 0.56, oakFrame, [bx - 0.70, 0.22, bz]);
  matte.box(0.06, 0.065, 0.56, oakFrame, [bx + 0.70, 0.22, bz]);
  matte.box(1.36, 0.032, 0.16, oakShelf, [bx, 0.255, bz - 0.16]);
  matte.box(1.36, 0.032, 0.16, oakShelf, [bx, 0.255, bz + 0.02]);
  matte.box(1.36, 0.032, 0.16, oakShelf, [bx, 0.255, bz + 0.20]);

  // Lower shelf supplies: tied bundle of golden broom twigs + two seasoned shaft blanks
  matte.tube([bx - 0.58, 0.34, bz + 0.08], [bx + 0.06, 0.35, bz + 0.14], 0.065, 0.095, 0xc89a50, 6, false);
  matte.cyl(0.088, 0.088, 0.05, 0x4b2c18, [bx - 0.26, 0.345, bz + 0.11], [0, 0, Math.PI * 0.5], 6, true);
  matte.tube([bx - 0.42, 0.31, bz - 0.15], [bx + 0.54, 0.31, bz - 0.19], 0.028, 0.032, 0xb87638, 6, false);
  matte.tube([bx - 0.36, 0.31, bz - 0.07], [bx + 0.58, 0.31, bz - 0.09], 0.026, 0.030, 0xe4dfd3, 6, false);

  // Corner bench vise (right-front near the Master) clamping a carved broom shaft blank
  const vx = bx + 0.855;
  const vz = bz - 0.18;
  matte.box(0.055, 0.15, 0.25, oakEnd, [vx, 0.80, vz]);
  metal.cyl(0.018, 0.018, 0.12, ironDark, [vx + 0.055, 0.78, vz], [0, 0, Math.PI * 0.5], 6, false);
  metal.cyl(0.011, 0.011, 0.22, steelBright, [vx + 0.095, 0.78, vz], [0.22, 0, 0], 6, false);
  // Half-carved honey-amber shaft resting in the vise jaw
  matte.tube([bx + 0.28, 0.905, bz - 0.14], [bx + 1.02, 0.92, bz - 0.24], 0.028, 0.024, 0xc8843b, 6, false);
  metal.cyl(0.031, 0.031, 0.036, brassWarm, [bx + 0.82, 0.916, bz - 0.21], [0, 0.14, Math.PI * 0.5], 6, true);

  // Tools on the tabletop: woodworker's mallet, block plane, two-handled drawknife, twine spool & wood shavings
  // Mallet
  matte.box(0.15, 0.088, 0.088, 0x734220, [bx - 0.44, 0.928, bz - 0.14], [0, 0.36, 0]);
  matte.box(0.028, 0.026, 0.25, 0xc4945c, [bx - 0.38, 0.905, bz + 0.02], [0, 0.36, 0]);
  // Block hand-plane
  matte.box(0.21, 0.058, 0.072, 0x56281a, [bx - 0.02, 0.912, bz - 0.17], [0, -0.26, 0]);
  metal.box(0.055, 0.068, 0.012, steelBright, [bx - 0.03, 0.952, bz - 0.17], [0.42, -0.26, 0]);
  // Two-handled drawknife
  metal.box(0.26, 0.012, 0.038, steelBright, [bx + 0.24, 0.892, bz + 0.10], [0, 0.18, 0]);
  matte.cyl(0.018, 0.015, 0.095, 0x6b3a1d, [bx + 0.10, 0.902, bz + 0.14], [Math.PI * 0.5, 0, -0.35], 6, false);
  matte.cyl(0.018, 0.015, 0.095, 0x6b3a1d, [bx + 0.38, 0.902, bz + 0.09], [Math.PI * 0.5, 0, 0.35], 6, false);
  // Hemp twine spool + spare brass ferrule ring
  matte.cyl(0.045, 0.045, 0.085, 0xdbc89a, [bx - 0.56, 0.926, bz + 0.17], null, 6, true);
  matte.cyl(0.056, 0.056, 0.014, oakEnd, [bx - 0.56, 0.972, bz + 0.17], null, 6, false);
  metal.cyl(0.044, 0.044, 0.026, brassWarm, [bx + 0.50, 0.896, bz + 0.15], null, 6, true);
  // Curled pale wood shavings scattered around the carving area
  matte.box(0.065, 0.012, 0.028, 0xe8ca8e, [bx + 0.56, 0.890, bz - 0.06], [0, 0.5, 0.12]);
  matte.box(0.055, 0.010, 0.024, 0xdfc080, [bx + 0.44, 0.889, bz - 0.22], [0, -0.7, -0.1]);
  matte.box(0.060, 0.012, 0.022, 0xecd298, [bx + 0.68, 0.890, bz - 0.01], [0, 1.1, 0.08]);

  // Back tool rail holding 3 upright chisels/rasps
  matte.box(0.76, 0.06, 0.04, oakFrame, [bx + 0.06, 0.915, bz + 0.34]);
  const chiselXs = [bx - 0.16, bx + 0.06, bx + 0.28];
  const handleHex = [0x8c4e24, 0x5c2e18, 0xa86b32];
  for (let i = 0; i < 3; i++) {
    matte.cyl(0.016, 0.014, 0.11, handleHex[i], [chiselXs[i], 1.00, bz + 0.34], null, 5, false);
    metal.box(0.022, 0.085, 0.009, steelBright, [chiselXs[i], 0.915, bz + 0.34]);
  }
}

/** Add one miniature/display broom in the rack using exact colours from WOOD_LOOKS. */
function addRackBroom(matte, metal, frame, slotX, woodId) {
  const look = WOOD_LOOKS[woodId] || WOOD_LOOKS.pine;
  const c = look.colors;

  // Leaning slightly backward in the rack (+Z is top lean, -Z is bottom bristle foot)
  const p0 = frame.pt(slotX, 0.24, -0.14); // bristle tip bottom (rests cleanly on catch trough)
  const pWaist = frame.pt(slotX, 0.64, -0.05); // bristle binding waist
  const pMid = frame.pt(slotX, 1.12, 0.06); // mid shaft / grip
  const pTop = frame.pt(slotX, 1.62, 0.17); // prow tip

  // Slightly kinked desert-stem posture for Big Sagebrush
  const midPt = woodId === 'sage'
    ? frame.pt(slotX + 0.035, 1.12, 0.055)
    : pMid;
  const topPt = woodId === 'sage'
    ? frame.pt(slotX - 0.025, 1.65, 0.18)
    : pTop;

  // Main wooden shaft (2 tapered segments + rounded prow cap)
  const rScale = look.shape?.shaftRadiusScale || 1.0;
  const rShaft = 0.026 * rScale;
  matte.tube(pWaist, midPt, rShaft * 1.06, rShaft, c.wood, 6, true);
  matte.tube(midPt, topPt, rShaft, rShaft * 0.82, c.woodWarm || c.wood, 6, false);

  // Leather grip wrap near the upper middle shaft
  const gA = [
    pWaist[0] + (midPt[0] - pWaist[0]) * 0.56,
    pWaist[1] + (midPt[1] - pWaist[1]) * 0.56,
    pWaist[2] + (midPt[2] - pWaist[2]) * 0.56,
  ];
  const gB = [
    pWaist[0] + (midPt[0] - pWaist[0]) * 0.98,
    pWaist[1] + (midPt[1] - pWaist[1]) * 0.98,
    pWaist[2] + (midPt[2] - pWaist[2]) * 0.98,
  ];
  matte.tube(gA, gB, rShaft * 1.18, rShaft * 1.16, c.leather, 6, true);

  // Metallic prow cap & twin binding bands in each wood's metal palette (brass / silver / copper / bronze)
  const prowTip = [
    topPt[0] + (topPt[0] - midPt[0]) * 0.12,
    topPt[1] + (topPt[1] - midPt[1]) * 0.12,
    topPt[2] + (topPt[2] - midPt[2]) * 0.12,
  ];
  metal.tube(topPt, prowTip, rShaft * 0.88, 0.008, c.brassBright || c.brass, 6, false);

  const b1A = [
    pWaist[0] + (midPt[0] - pWaist[0]) * 0.04,
    pWaist[1] + (midPt[1] - pWaist[1]) * 0.04,
    pWaist[2] + (midPt[2] - pWaist[2]) * 0.04,
  ];
  const b1B = [
    pWaist[0] + (midPt[0] - pWaist[0]) * 0.16,
    pWaist[1] + (midPt[1] - pWaist[1]) * 0.16,
    pWaist[2] + (midPt[2] - pWaist[2]) * 0.16,
  ];
  metal.tube(b1A, b1B, rShaft * 1.48, rShaft * 1.24, c.brass, 6, true);

  const b2A = [
    pWaist[0] - (midPt[0] - pWaist[0]) * 0.14,
    pWaist[1] - (midPt[1] - pWaist[1]) * 0.14,
    pWaist[2] - (midPt[2] - pWaist[2]) * 0.14,
  ];
  const b2B = [
    pWaist[0] - (midPt[0] - pWaist[0]) * 0.04,
    pWaist[1] - (midPt[1] - pWaist[1]) * 0.04,
    pWaist[2] - (midPt[2] - pWaist[2]) * 0.04,
  ];
  metal.tube(b2A, b2B, rShaft * 2.05, rShaft * 1.72, c.brassBright || c.brass, 6, true);

  // Signature wood details so all 6 Nevada species read distinctly side by side
  if (woodId === 'aspen') {
    // Dark charcoal eye knots on the chalk-white bark
    const k1 = frame.pt(slotX + 0.018, 1.32, 0.09);
    const k2 = frame.pt(slotX - 0.016, 1.47, 0.12);
    matte.box(0.018, 0.036, 0.026, c.knot, k1, [0, frame.yaw, 0.1]);
    matte.box(0.016, 0.030, 0.024, c.knot, k2, [0, frame.yaw, -0.1]);
  } else if (woodId === 'juniper') {
    // Blue-grey juniper berry beads nestled at the copper binding
    const j1 = frame.pt(slotX - 0.038, 0.63, -0.09);
    const j2 = frame.pt(slotX + 0.036, 0.61, -0.09);
    matte.box(0.030, 0.030, 0.030, c.berryLight || c.berry, j1, [0.4, frame.yaw, 0.4]);
    matte.box(0.028, 0.028, 0.028, c.berry, j2, [0.3, frame.yaw, -0.3]);
  } else if (woodId === 'bristlecone') {
    // Raised helical spiral-grain ridges along the pale-gold shaft
    const s1 = frame.pt(slotX + 0.020, 1.28, 0.08);
    const s2 = frame.pt(slotX - 0.020, 1.44, 0.12);
    matte.box(0.018, 0.060, 0.018, c.spiralGroove, s1, [0.2, frame.yaw, 0.45]);
    matte.box(0.018, 0.060, 0.018, c.spiralGroove, s2, [0.2, frame.yaw, 0.45]);
  }

  // Bristle fan shaped to each wood's silhouette (wide aspen, cropped mahogany, plump bristlecone, airy sage)
  const bristleBottomY = woodId === 'mahogany' ? 0.34 : woodId === 'bristlecone' ? 0.28 : 0.21;
  const bristleWidth = woodId === 'aspen' ? 0.098
    : woodId === 'mahogany' ? 0.072
    : woodId === 'bristlecone' ? 0.092
    : woodId === 'sage' ? 0.086
    : 0.082;
  const pBristleMid = frame.pt(slotX, (bristleBottomY + 0.64) * 0.5, -0.10);
  const pBristleTip = frame.pt(slotX, bristleBottomY, -0.15);

  matte.tube(pWaist, pBristleMid, rShaft * 1.45, bristleWidth, c.twigMid, 6, false);
  matte.tube(pBristleMid, pBristleTip, bristleWidth, bristleWidth * (woodId === 'mahogany' ? 0.78 : 0.36), c.twigWarm || c.twigLight, 6, false);

  // 4 outer splay fronds for crisp bristle colour richness (dark base -> bright tip)
  const frondOffsets = [
    [-bristleWidth * 0.72, -0.02],
    [bristleWidth * 0.72, -0.02],
    [-bristleWidth * 0.36, -bristleWidth * 0.58],
    [bristleWidth * 0.36, bristleWidth * 0.55],
  ];
  const frondColors = [c.twigLight, c.twigTip, c.twigWarm, c.leaf || c.twigTip];
  for (let f = 0; f < frondOffsets.length; f++) {
    const [fx, fz] = frondOffsets[f];
    const fStart = frame.pt(slotX + fx * 0.35, 0.58, -0.06 + fz * 0.35);
    const fEnd = frame.pt(slotX + fx * 1.05, bristleBottomY + 0.02 + (f % 2) * 0.03, -0.145 + fz * 0.85);
    matte.tube(fStart, fEnd, 0.024, 0.011, frondColors[f], 4, false);
  }
  void p0;
}

function addBroomRack(matte, metal) {
  const frame = makeSubFrame(-0.98, 0, 0.08, 0.16);
  const oakDark = 0x613a1d;
  const oakMid = 0x7b4c27;
  const oakRail = 0x89562e;

  // Left and right A-frame trestle uprights (sunk -0.14 m into the grass)
  for (const side of [-0.70, 0.70]) {
    matte.tube(frame.pt(side, -0.14, -0.22), frame.pt(side, 1.12, 0.06), 0.038, 0.034, oakDark, 4, false);
    matte.tube(frame.pt(side, -0.14, 0.28), frame.pt(side, 1.12, 0.06), 0.038, 0.034, oakDark, 4, false);
    matte.box(0.065, 0.055, 0.44, oakMid, frame.pt(side, 0.18, 0.03), [0, frame.yaw, 0]);
  }

  // Elevated bristle catch-trough (y = 0.17 m) and upper notched cradle rail (y = 1.08 m)
  matte.box(1.46, 0.048, 0.30, oakMid, frame.pt(0, 0.17, -0.06), [0, frame.yaw, 0]);
  matte.box(1.46, 0.065, 0.035, oakDark, frame.pt(0, 0.21, -0.20), [0, frame.yaw, 0]);
  matte.box(1.48, 0.068, 0.075, oakRail, frame.pt(0, 1.08, 0.06), [0, frame.yaw, 0]);

  // 7 wooden divider pegs framing the 6 broom slots
  const spacing = 0.22;
  const startX = -((WOODS.length - 1) * spacing) * 0.5;
  for (let i = 0; i <= WOODS.length; i++) {
    const px = startX - spacing * 0.5 + i * spacing;
    matte.box(0.022, 0.038, 0.085, oakDark, frame.pt(px, 1.09, -0.01), [0, frame.yaw, 0]);
  }

  // Six display brooms — one in each Nevada wood's exact colours from woods-look.js
  for (let i = 0; i < WOODS.length; i++) {
    addRackBroom(matte, metal, frame, startX + i * spacing, WOODS[i].id);
  }
}

function addSignpostAndLantern(matte, metal, glow) {
  const px = -0.14;
  const pz = 0.52;
  const postWood = 0x5c371b;
  const armWood = 0x6b4122;
  const frameWood = 0x8f5a2c;
  const stonePlinth = 0x8d887c;
  const signPanel = 0x162b46;
  const bannerGold = 0xe8ab34;
  const bannerNavy = 0x183152;
  const ironBlack = 0x2a3038;
  const goldBright = 0xf7d264;
  const goldWarm = 0xdba93c;
  const lanternGlass = 0xffcf62;

  // Grounded stone & timber plinth + tall 4.68 m landmark signpost (clear above crowds, easy to spot at 60 m)
  matte.box(0.38, 0.28, 0.38, stonePlinth, [px, 0.04, pz]);
  matte.box(0.24, 0.14, 0.24, armWood, [px, 0.22, pz]);
  matte.box(0.14, 4.82, 0.14, postWood, [px, 2.25, pz]);
  matte.box(0.21, 0.08, 0.21, frameWood, [px, 4.68, pz]);
  metal.cone(0.095, 0.22, goldWarm, [px, 4.82, pz], null, 4, false);

  // High sunlit golden workshop pennant flag near the masthead (reads immediately from 60 m against dark elms)
  metal.box(1.16, 0.036, 0.036, goldWarm, [px - 0.56, 4.46, pz]);
  metal.cone(0.034, 0.08, goldBright, [px - 1.18, 4.46, pz], [0, 0, Math.PI * 0.5], 4, false);
  matte.box(0.84, 0.44, 0.028, bannerGold, [px - 0.50, 4.21, pz]);
  matte.box(0.84, 0.10, 0.034, bannerNavy, [px - 0.50, 4.21, pz]);
  // Crisp tapered triangular pennant point at the outer fly end
  matte.add(
    new THREE.ConeGeometry(0.22, 0.30, 4),
    bannerGold,
    [px - 1.07, 4.21, pz],
    [0, 0, Math.PI * 0.5],
    [1, 1, 0.08],
  );
  glow.box(0.76, 0.035, 0.040, lanternGlass, [px - 0.50, 4.38, pz]);

  // Horizontal overhanging cross-arm reaching over the workbench + diagonal timber brace
  matte.box(1.68, 0.11, 0.10, armWood, [px + 0.66, 3.82, pz]);
  matte.tube([px + 0.04, 3.14, pz], [px + 0.64, 3.79, pz], 0.048, 0.048, postWood, 4, false);
  metal.box(0.13, 0.13, 0.12, ironBlack, [px + 1.48, 3.82, pz]);

  // Double-sided framed hanging signboard (y = 2.78..3.54 m, width 1.24 m)
  const sx = px + 0.68;
  const sy = 3.16;
  // Twin iron hanging straps
  metal.box(0.038, 0.26, 0.038, ironBlack, [sx - 0.42, 3.66, pz]);
  metal.box(0.038, 0.26, 0.038, ironBlack, [sx + 0.42, 3.66, pz]);

  // Deep slate-navy signboard core + 4 warm oak border rails + 4 brass corner brackets
  matte.box(1.14, 0.64, 0.060, signPanel, [sx, sy, pz]);
  matte.box(1.26, 0.068, 0.088, frameWood, [sx, sy + 0.345, pz]);
  matte.box(1.26, 0.068, 0.088, frameWood, [sx, sy - 0.345, pz]);
  matte.box(0.068, 0.75, 0.088, frameWood, [sx - 0.595, sy, pz]);
  matte.box(0.068, 0.75, 0.088, frameWood, [sx + 0.595, sy, pz]);
  for (const cx of [-0.57, 0.57]) {
    for (const cy of [-0.33, 0.33]) {
      metal.box(0.105, 0.105, 0.098, goldWarm, [sx + cx, sy + cy, pz]);
    }
  }

  // Bold raised golden flying-broom silhouette mounted on BOTH faces (-Z front and +Z back)
  const tilt = 0.24;
  for (const face of [-1, 1]) {
    const fz = pz + face * 0.040;
    const gz = pz + face * 0.050;
    // Broom shaft slanted upward in flight
    metal.box(0.80, 0.050, 0.020, goldBright, [sx - 0.08, sy - 0.015, fz], [0, 0, tilt]);
    // Binding collar band
    metal.box(0.056, 0.088, 0.024, goldWarm, [sx + 0.16, sy + 0.044, fz], [0, 0, tilt]);
    // Flared 3-layer broom bristle silhouette on the upper tail
    metal.box(0.30, 0.130, 0.020, goldBright, [sx + 0.33, sy + 0.086, fz], [0, 0, tilt]);
    metal.box(0.27, 0.058, 0.020, goldWarm, [sx + 0.33, sy + 0.162, fz], [0, 0, tilt + 0.28]);
    metal.box(0.27, 0.058, 0.020, goldWarm, [sx + 0.34, sy + 0.010, fz], [0, 0, tilt - 0.28]);
    // Crisp glowing golden inlay so the broom silhouette stays readable at night from 60 m
    glow.box(0.68, 0.026, 0.012, lanternGlass, [sx - 0.08, sy - 0.015, gz], [0, 0, tilt]);
    glow.box(0.24, 0.078, 0.012, lanternGlass, [sx + 0.32, sy + 0.084, gz], [0, 0, tilt]);
  }

  // Generous hanging craftsman lantern at the outer cross-arm tip (warm amber beacon at 60 m by night)
  const lx = px + 1.46;
  const ly = 3.30;
  metal.box(0.026, 0.22, 0.026, ironBlack, [lx, 3.68, pz]);
  metal.cone(0.20, 0.15, ironBlack, [lx, ly + 0.26, pz], null, 4, false);
  metal.box(0.28, 0.038, 0.28, ironBlack, [lx, ly - 0.21, pz]);
  for (const rx of [-0.115, 0.115]) {
    for (const rz of [-0.115, 0.115]) {
      metal.box(0.024, 0.40, 0.024, ironBlack, [lx + rx, ly, pz + rz]);
    }
  }
  glow.cyl(0.115, 0.098, 0.36, lanternGlass, [lx, ly, pz], null, 6, false);

  // Small warm tabletop workshop lantern resting on the back-left corner of the workbench
  const tlx = 0.04;
  const tlz = 0.20;
  metal.box(0.13, 0.024, 0.13, ironBlack, [tlx, 0.895, tlz]);
  metal.cone(0.095, 0.075, ironBlack, [tlx, 1.125, tlz], null, 4, false);
  glow.cyl(0.056, 0.052, 0.17, lanternGlass, [tlx, 0.995, tlz], null, 5, false);
}

/**
 * Create the Broom Master's workbench, six-wood broom rack, and tall flying-broom signpost.
 * Returns `{ group, update(dt, camera), dispose() }`.
 */
export function createBroomStall({ ctx = null, engine = null, x = 0, z = 0, y, heading = 0 } = {}) {
  const c = ctx || engine?.ctx || null;
  const scene = c?.scene || engine?.scene || null;

  let resolvedY = Number.isFinite(y) ? y : 0;
  if (!Number.isFinite(y) && c) {
    try {
      const gy = walkableY(c, x, z);
      resolvedY = Number.isFinite(gy) ? gy : (c.heightAt?.(x, z) || 0);
    } catch {
      const gy = c.heightAt?.(x, z);
      resolvedY = Number.isFinite(gy) ? gy : 0;
    }
  }

  const matteBuilder = new ColorGeoBuilder();
  const metalBuilder = new ColorGeoBuilder();
  const glowBuilder = new ColorGeoBuilder();

  addWorkbench(matteBuilder, metalBuilder);
  addBroomRack(matteBuilder, metalBuilder);
  addSignpostAndLantern(matteBuilder, metalBuilder, glowBuilder);

  const matteGeo = matteBuilder.build();
  const metalGeo = metalBuilder.build();
  const glowGeo = glowBuilder.build();

  const matteMat = patchCharacterNightMaterial(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.04,
    }),
  );

  const metalMat = patchCharacterNightMaterial(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.30,
      metalness: 0.52,
    }),
  );

  const glowMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.24,
    metalness: 0.0,
    emissive: new THREE.Color(0xffb444),
    emissiveIntensity: 0.24,
  });

  const group = new THREE.Group();
  group.name = 'broom:master-stall';
  group.position.set(x, resolvedY, z);
  group.rotation.y = heading - Math.PI * 0.5;

  const matteMesh = new THREE.Mesh(matteGeo, matteMat);
  matteMesh.name = 'broom:stall-wood';
  matteMesh.castShadow = false;
  matteMesh.receiveShadow = false;

  const metalMesh = new THREE.Mesh(metalGeo, metalMat);
  metalMesh.name = 'broom:stall-metal';
  metalMesh.castShadow = false;
  metalMesh.receiveShadow = false;

  const glowMesh = new THREE.Mesh(glowGeo, glowMat);
  glowMesh.name = 'broom:stall-lantern';
  glowMesh.castShadow = false;
  glowMesh.receiveShadow = false;

  group.add(matteMesh, metalMesh, glowMesh);
  if (scene) scene.add(group);

  let elapsed = 0;
  let disposed = false;

  function readNightFactor() {
    if (typeof c?.nightFactor === 'function') {
      const n = c.nightFactor();
      if (Number.isFinite(n)) return Math.max(0, Math.min(1, n));
    }
    const en = engine?.nightFactor;
    return Number.isFinite(en) ? Math.max(0, Math.min(1, en)) : 0;
  }

  function update(dt, camera) {
    if (disposed || !group.parent) return;
    const safeDt = Math.min(0.05, Math.max(0, Number(dt) || 0));
    elapsed += safeDt;

    const cam = camera || engine?.camera || c?.camera || null;
    if (cam?.position) {
      const dx = group.position.x - cam.position.x;
      const dz = group.position.z - cam.position.z;
      let vis = dx * dx + dz * dz <= STALL_MAX_VIS_SQ;
      if (vis && cam.projectionMatrix && cam.matrixWorldInverse) {
        _projScreen.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
        _frustum.setFromProjectionMatrix(_projScreen);
        _sphere.center.set(group.position.x, group.position.y + 2.2, group.position.z);
        vis = _frustum.intersectsSphere(_sphere);
      }
      group.visible = vis;
      if (!vis) return;
    }

    const nf = readNightFactor();
    const shimmer = nf > 0.02 ? Math.sin(elapsed * 3.1) * 0.10 * nf : 0;
    glowMat.emissiveIntensity = 0.26 + nf * 2.55 + shimmer;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (group.parent) group.parent.remove(group);
    matteGeo.dispose();
    metalGeo.dispose();
    glowGeo.dispose();
    matteMat.dispose();
    metalMat.dispose();
    glowMat.dispose();
  }

  return {
    group,
    update,
    dispose,
  };
}
