// Procedural low-poly visuals for Santa's sleigh, nine reindeer, night trail, glow, far silhouette, and daily gift box.
// Zero lights, zero shadow casters, zero fetched assets, and zero per-frame allocations in update().
import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, CatmullRomCurve3,
  Color, ConeGeometry, CylinderGeometry, DoubleSide, DynamicDrawUsage, Euler, ExtrudeGeometry,
  FrontSide, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial,
  MeshLambertMaterial, OctahedronGeometry, Quaternion, RingGeometry, Shape, SphereGeometry,
  Sprite, SpriteMaterial, SRGBColorSpace, TorusGeometry, TubeGeometry, Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Shared scratch objects reused across builders and per-frame updates (zero allocations in update).
const _col = new Color();
const _colB = new Color();
const _m4 = new Matrix4();
const _q = new Quaternion();
const _e = new Euler();
const _vA = new Vector3();
const _vB = new Vector3();
const _vDir = new Vector3();
const _vPos = new Vector3();
const _vScale = new Vector3(1, 1, 1);
const _upY = new Vector3(0, 1, 0);

// Level-of-detail thresholds with 20 m hysteresis around 300 m.
const LOD_FAR_SQ = 310 * 310;
const LOD_NEAR_SQ = 290 * 290;

// Reindeer formation in rig-local space (facing +Z, sleigh seat at origin, whole train ~22 m long).
// Row 0 is the front leader with the bright red nose; rows 1..8 are the four pairs behind.
const REINDEER_SLOTS = [
  [0.0, 0.58, 17.3, 0.0, 1],
  [1.25, 0.42, 14.2, 0.95, 0], [-1.25, 0.42, 14.2, 1.20, 0],
  [1.25, 0.25, 11.1, 1.90, 0], [-1.25, 0.25, 11.1, 2.15, 0],
  [1.25, 0.05, 8.0, 2.85, 0], [-1.25, 0.05, 8.0, 3.10, 0],
  [1.25, -0.15, 4.9, 3.80, 0], [-1.25, -0.15, 4.9, 4.05, 0],
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const finiteOr = (v, fb) => (Number.isFinite(v) ? v : fb);

/** Convert a raw geometry to non-indexed, strip UVs, compute normals, and bake vertex colors + optional attributes. */
function preparePart(rawGeo, colorOrFn, extra) {
  const g = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
  rawGeo.dispose();
  g.deleteAttribute('uv');
  if (!g.getAttribute('normal')) g.computeVertexNormals();

  const pos = g.getAttribute('position');
  const norm = g.getAttribute('normal');
  const n = pos.count;
  const colors = new Float32Array(n * 3);
  if (typeof colorOrFn === 'function') {
    for (let i = 0; i < n; i++) {
      colorOrFn(pos.getX(i), pos.getY(i), pos.getZ(i), norm.getX(i), norm.getY(i), norm.getZ(i), _col);
      colors[i * 3] = _col.r; colors[i * 3 + 1] = _col.g; colors[i * 3 + 2] = _col.b;
    }
  } else {
    _col.setHex(colorOrFn);
    for (let i = 0; i < n; i++) {
      colors[i * 3] = _col.r; colors[i * 3 + 1] = _col.g; colors[i * 3 + 2] = _col.b;
    }
  }
  g.setAttribute('color', new BufferAttribute(colors, 3));

  if (extra) {
    if (extra.glow !== undefined) {
      const a = new Float32Array(n); a.fill(extra.glow);
      g.setAttribute('aGlow', new BufferAttribute(a, 1));
    }
    if (extra.leg !== undefined) {
      const a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        a[i * 3] = extra.leg[0]; a[i * 3 + 1] = extra.leg[1]; a[i * 3 + 2] = extra.leg[2];
      }
      g.setAttribute('aLeg', new BufferAttribute(a, 3));
    }
    if (extra.nose !== undefined) {
      const a = new Float32Array(n); a.fill(extra.nose);
      g.setAttribute('aNose', new BufferAttribute(a, 1));
    }
  }
  return g;
}

/** Add an open tapered tube from (ax, ay, az) to (bx, by, bz). */
function pushTube(parts, ax, ay, az, bx, by, bz, r0, r1, segs, col, extra) {
  _vA.set(ax, ay, az);
  _vB.set(bx, by, bz);
  _vDir.subVectors(_vB, _vA);
  const len = _vDir.length();
  if (len < 1e-4) return;
  const g = new CylinderGeometry(r1, r0, len, segs, 1, true);
  g.translate(0, len * 0.5, 0);
  _q.setFromUnitVectors(_upY, _vDir.divideScalar(len));
  _vScale.set(1, 1, 1);
  _m4.compose(_vA, _q, _vScale);
  g.applyMatrix4(_m4);
  parts.push(preparePart(g, col, extra));
}

function mergeParts(parts) {
  const merged = mergeGeometries(parts, false);
  for (let i = 0; i < parts.length; i++) parts[i].dispose();
  merged.computeBoundingSphere();
  return merged;
}

/** Vertex-colored Lambert material with soft self-lit lift so models stay legible in the night sky. */
function makeNightLambert(uNight, boost, key, { side = FrontSide, hasGlow = false } = {}) {
  const mat = new MeshLambertMaterial({ color: 0xffffff, vertexColors: true, side, fog: true });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = uNight;
    if (hasGlow) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGlow;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;');
    }
    const gDecl = hasGlow ? 'varying float vGlow;\n' : '';
    const gTerm = hasGlow ? ' + vGlow * (0.75 + uNight * 0.75)' : '';
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${gDecl}uniform float uNight;`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * (0.14 + uNight * ${boost.toFixed(2)}${gTerm});`,
      );
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

/** Count rendered triangles of a Three.js object (indexed or non-indexed, multiplied by InstancedMesh count). */
function trianglesOf(obj) {
  const geo = obj.geometry;
  if (!geo) return 0;
  const per = geo.index ? geo.index.count / 3 : (geo.getAttribute('position')?.count || 0) / 3;
  return Math.round(per * (obj.isInstancedMesh ? obj.count : 1));
}

function measureObjects(list) {
  let drawCalls = 0;
  let triangles = 0;
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (o && (o.isMesh || o.isInstancedMesh || o.isSprite || o.isLine || o.isPoints)) {
      drawCalls++;
      triangles += trianglesOf(o);
    }
  }
  return { drawCalls, triangles };
}

function countLightsAndShadows(root) {
  let lights = 0;
  let shadowCasters = 0;
  root.traverse((o) => {
    if (o.isLight) lights++;
    if (o.castShadow) shadowCasters++;
  });
  return { lights, shadowCasters };
}

/** Create the single 64 px radial glow texture when a browser DOM exists (returns null under Node). */
function createGlowTexture() {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext && c.getContext('2d');
  if (!ctx) return null;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0.0, 'rgba(255,246,206,1)');
  g.addColorStop(0.28, 'rgba(255,222,138,0.72)');
  g.addColorStop(0.62, 'rgba(255,182,76,0.24)');
  g.addColorStop(1.0, 'rgba(255,152,42,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

// ============================================================================
// 1. SLEIGH + SANTA + GIFT SACK + REINS (ONE MERGED MESH, FACING +Z)
// ============================================================================
function buildSleighAndSantaGeometry() {
  const parts = [];
  const push = (g, col, glow = 0) => parts.push(preparePart(g, col, { glow }));
  const tube = (ax, ay, az, bx, by, bz, r0, r1, segs, col) =>
    pushTube(parts, ax, ay, az, bx, by, bz, r0, r1, segs, col, { glow: 0 });
  const box = (w, h, d, x, y, z, col, rx = 0) => {
    const g = new BoxGeometry(w, h, d);
    if (rx) g.rotateX(rx);
    g.translate(x, y, z);
    push(g, col);
  };
  const sph = (r, ws, hs, x, y, z, sx, sy, sz, col) => {
    const g = new SphereGeometry(r, ws, hs);
    g.scale(sx, sy, sz);
    g.translate(x, y, z);
    push(g, col);
  };
  const oct = (r, x, y, z, col, sx = 1, sy = 1, sz = 1, glow = 0) => {
    const g = new OctahedronGeometry(r, 0);
    if (sx !== 1 || sy !== 1 || sz !== 1) g.scale(sx, sy, sz);
    g.translate(x, y, z);
    push(g, col, glow);
  };
  const cyl = (rt, rb, h, segs, x, y, z, col, rx = 0, rz = 0, open = false) => {
    const g = new CylinderGeometry(rt, rb, h, segs, 1, open);
    if (rx) g.rotateX(rx);
    if (rz) g.rotateZ(rz);
    g.translate(x, y, z);
    push(g, col);
  };
  const tor = (r, tr, rs, ts, x, y, z, col, rx = Math.PI / 2) => {
    const g = new TorusGeometry(r, tr, rs, ts);
    if (rx) g.rotateX(rx);
    g.translate(x, y, z);
    push(g, col);
  };
  const curvePts = (x, pairs) => pairs.map(([y, z]) => new Vector3(x, y, z));

  const GOLD_B = 0xf5cc52, GOLD_R = 0xd9a42e, RED_SUIT = 0xd61f2f, FUR = 0xf9f7f1, DARK = 0x1e1d22;
  const sleighCol = (_x, y, _z, _nx, ny, _nz, out) => {
    out.setHex(0x9b1220);
    _colB.setHex(0xc21b2b);
    out.lerp(_colB, clamp((y + 0.45) / 1.7 + ny * 0.25, 0, 1));
  };

  // Curved gold runners with front scroll curls, stanchions, and crossbars.
  const runnerProfile = [
    [-0.82, -3.25], [-1.10, -2.68], [-1.10, 0.0], [-1.10, 1.85],
    [-0.82, 2.66], [-0.22, 3.14], [0.25, 2.94], [0.12, 2.58],
  ];
  for (const s of [-1, 1]) {
    const rx = s * 1.06;
    push(new TubeGeometry(new CatmullRomCurve3(curvePts(rx, runnerProfile)), 16, 0.068, 5, false), (_x, _y, _z, _nx, ny, _nz, out) => {
      out.setHex(GOLD_R);
      _colB.setHex(GOLD_B);
      out.lerp(_colB, clamp(ny * 0.5 + 0.5, 0, 1));
    });
    for (const sz of [-2.10, -0.20, 1.55]) tube(rx, -1.08, sz, s * 0.94, -0.44, sz, 0.048, 0.042, 4, GOLD_R);
  }
  tube(-1.06, -1.06, -2.10, 1.06, -1.06, -2.10, 0.040, 0.040, 4, GOLD_R);
  tube(-1.06, -1.06, 1.55, 1.06, -1.06, 1.55, 0.040, 0.040, 4, GOLD_R);
  tube(-1.02, -0.35, 2.34, 1.02, -0.35, 2.34, 0.046, 0.046, 4, GOLD_B);

  // Sculpted crimson side walls and gold upper trim rails.
  const sidePts = [
    [-2.75, -0.45], [1.95, -0.45], [2.45, 0.12], [2.65, 0.86], [2.26, 1.04], [1.76, 0.64],
    [0.95, 0.30], [-0.35, 0.35], [-1.26, 0.72], [-2.55, 1.34], [-3.06, 1.14], [-2.90, 0.34],
  ];
  const shape = new Shape();
  shape.moveTo(sidePts[0][0], sidePts[0][1]);
  for (let i = 1; i < sidePts.length; i++) shape.lineTo(sidePts[i][0], sidePts[i][1]);
  shape.closePath();

  const trimProfile = [
    [0.86, 2.65], [1.04, 2.26], [0.64, 1.76], [0.30, 0.95],
    [0.35, -0.35], [0.72, -1.26], [1.34, -2.55], [1.14, -3.06],
  ];
  for (const s of [-1, 1]) {
    const wall = new ExtrudeGeometry(shape, { depth: 0.14, bevelEnabled: false, curveSegments: 1 });
    wall.rotateY(-Math.PI / 2);
    wall.translate(s > 0 ? 1.08 : -0.94, 0, 0);
    push(wall, sleighCol);
    push(new TubeGeometry(new CatmullRomCurve3(curvePts(s * 1.01, trimProfile)), 12, 0.056, 4, false), GOLD_B);
  }

  // Floor, prow, rear panel, gold rolled lips, seat, and glowing brass prow lantern.
  box(1.94, 0.14, 4.72, 0, -0.45, -0.38, 0x541820);
  box(1.94, 1.48, 0.16, 0, 0.24, 2.24, sleighCol, 0.40);
  box(1.94, 1.76, 0.16, 0, 0.42, -2.84, sleighCol, -0.18);
  box(1.88, 0.22, 0.96, 0, -0.10, 0.08, 0x6f111d);
  box(1.88, 0.88, 0.20, 0, 0.38, -0.46, 0x8a1523, -0.16);
  cyl(0.11, 0.11, 2.18, 6, 0, 0.94, 2.40, GOLD_B, 0, Math.PI / 2);
  cyl(0.11, 0.11, 2.18, 6, 0, 1.24, -2.80, GOLD_B, 0, Math.PI / 2);
  cyl(0.11, 0.09, 0.09, 5, 0, 1.06, 2.44, GOLD_R);
  oct(0.13, 0, 1.19, 2.44, 0xffe48c, 1, 1, 1, 1.0);
  const lCap = new ConeGeometry(0.14, 0.12, 5); lCap.translate(0, 1.33, 2.44); push(lCap, GOLD_B);

  // Santa Claus (1.5x life size): red suit, white fur trim & beard, belt, mittens, red hat with white bobble.
  for (const s of [-1, 1]) {
    tube(s * 0.26, 0.04, 0.16, s * 0.28, -0.02, 0.88, 0.18, 0.16, 6, RED_SUIT);
    tube(s * 0.28, -0.02, 0.88, s * 0.30, -0.34, 1.18, 0.14, 0.13, 5, DARK);
    box(0.24, 0.18, 0.38, s * 0.30, -0.34, 1.30, DARK);
    tube(s * 0.52, 0.98, 0.12, s * 0.48, 0.76, 0.64, 0.16, 0.13, 5, RED_SUIT);
    tube(s * 0.48, 0.76, 0.64, s * 0.36, 0.66, 1.02, 0.13, 0.12, 5, RED_SUIT);
    cyl(0.145, 0.145, 0.13, 6, s * 0.37, 0.67, 0.98, FUR, Math.PI / 2 - 0.22);
    oct(0.13, s * 0.34, 0.65, 1.12, 0x1b5c34, 1.0, 0.85, 1.25);
    oct(0.036, s * 0.12, 1.50, 0.43, 0x18181c);
  }
  sph(0.58, 7, 5, 0, 0.62, 0.06, 1.06, 1.18, 0.94, RED_SUIT);
  box(0.20, 1.02, 0.18, 0, 0.64, 0.54, FUR);
  tor(0.55, 0.095, 4, 8, 0, 0.09, 0.06, FUR);
  cyl(0.57, 0.59, 0.18, 8, 0, 0.44, 0.06, DARK, 0, 0, true);
  box(0.25, 0.22, 0.10, 0, 0.44, 0.60, GOLD_B);
  sph(0.35, 7, 5, 0, 1.44, 0.12, 1, 1, 1, (_x, y, z, _nx, _ny, _nz, out) => {
    out.setHex(z > 0.30 && y < 1.48 ? 0xf2a58c : 0xf4c29f);
  });
  oct(0.068, 0, 1.43, 0.49, 0xe37c6d);
  sph(0.32, 6, 4, 0, 1.06, 0.36, 1.06, 1.26, 0.84, FUR);
  sph(0.26, 6, 4, 0, 1.28, 0.34, 1.28, 0.72, 0.82, FUR);
  box(0.42, 0.10, 0.14, 0, 1.35, 0.48, FUR);
  tor(0.35, 0.095, 5, 8, 0, 1.64, 0.09, FUR, Math.PI / 2 - 0.18);
  tube(0, 1.66, 0.08, 0.08, 2.12, -0.18, 0.34, 0.16, 7, RED_SUIT);
  tube(0.08, 2.12, -0.18, 0.20, 1.84, -0.60, 0.16, 0.05, 6, RED_SUIT);
  sph(0.15, 6, 4, 0.21, 1.80, -0.64, 1, 1, 1, FUR);

  // Bulging gift sack behind the seat with colorful wrapped boxes and a candy cane.
  sph(0.92, 8, 5, 0, 0.56, -1.62, 1.06, 0.98, 0.94, (_x, y, _z, _nx, ny, _nz, out) => {
    out.setHex(0x734927);
    _colB.setHex(0x9b663a);
    out.lerp(_colB, clamp((y + 0.2) / 1.5 + ny * 0.25, 0, 1));
  });
  tor(0.56, 0.068, 4, 8, 0, 1.24, -1.62, GOLD_B);
  cyl(0.76, 0.54, 0.32, 8, 0, 1.40, -1.62, 0xaa7446, 0, 0, true);

  for (const [gx, gy, gz, gw, gh, gd, rx, ry, rz, bc, rc] of [
    [-0.34, 1.62, -1.48, 0.42, 0.46, 0.42, 0.18, 0.35, 0.24, 0x1d8a48, GOLD_B],
    [0.30, 1.68, -1.56, 0.46, 0.42, 0.44, -0.15, -0.45, -0.22, 0x1b5299, 0xdce4ee],
    [-0.02, 1.76, -1.86, 0.44, 0.44, 0.38, -0.28, 0.20, 0.06, 0xedb932, RED_SUIT],
    [0.14, 1.54, -1.26, 0.36, 0.36, 0.36, 0.22, 0.62, -0.14, 0xd6243a, FUR],
  ]) {
    _e.set(rx, ry, rz); _q.setFromEuler(_e); _vPos.set(gx, gy, gz); _vScale.set(1, 1, 1);
    _m4.compose(_vPos, _q, _vScale);
    for (const [w, h, d, c] of [[gw, gh, gd, bc], [gw * 0.2, gh + 0.02, gd + 0.02, rc], [gw + 0.02, gh + 0.02, gd * 0.2, rc]]) {
      const m = new BoxGeometry(w, h, d); m.applyMatrix4(_m4); push(m, c);
    }
  }
  tube(0.56, 1.38, -1.38, 0.68, 1.88, -1.32, 0.045, 0.045, 4, FUR);
  tube(0.68, 1.88, -1.32, 0.80, 1.98, -1.32, 0.045, 0.045, 4, RED_SUIT);
  tube(0.80, 1.98, -1.32, 0.88, 1.84, -1.32, 0.045, 0.042, 4, FUR);

  // Thin reins from Santa's mittens through every pair to the leader, plus lower pull traces.
  for (const s of [-1, 1]) {
    const sx = s * 1.25;
    const pts = [
      [s * 0.34, 0.65, 1.12], [s * 0.82, 0.56, 2.58], [s * 1.08, 0.26, 3.95],
      [sx, 0.18, 5.65], [sx, 0.38, 8.75], [sx, 0.58, 11.85], [sx, 0.75, 14.95], [0, 0.92, 18.02],
    ];
    for (let i = 0; i < pts.length - 1; i++) {
      tube(pts[i][0], pts[i][1], pts[i][2], pts[i + 1][0], pts[i + 1][1], pts[i + 1][2], 0.032, 0.032, 3, 0xdba844);
    }
    tube(s * 0.92, -0.35, 2.34, sx, -0.15, 5.05, 0.028, 0.028, 3, 0x784925);
  }

  return mergeParts(parts);
}

// ============================================================================
// 2. SINGLE SCULPTED REINDEER GEOMETRY FOR INSTANCEDMESH (9 INSTANCES)
// ============================================================================
function buildReindeerGeometry() {
  const parts = [];
  const S = 1.55;
  const NO_LEG = [0, 0, 0];
  const push = (g, col, leg = NO_LEG, nose = 0) => parts.push(preparePart(g, col, { leg, nose }));
  const tube = (ax, ay, az, bx, by, bz, r0, r1, segs, col, leg = NO_LEG) =>
    pushTube(parts, ax, ay, az, bx, by, bz, r0, r1, segs, col, { leg, nose: 0 });

  const COAT = 0x7d4f2e, DARK = 0x5d391e, CREAM = 0xebe1cc, BONE = 0xdfd2ba;

  // Torso (brown back, lighter cream belly), fluffy chest ruff, and uplifted tail.
  const body = new SphereGeometry(0.32 * S, 7, 5);
  body.scale(0.84, 0.90, 1.72);
  push(body, (_x, y, z, _nx, ny, _nz, out) => {
    out.setHex(y < -0.22 || (z > 0.36 && ny < 0.22) ? CREAM : ny > 0.45 ? DARK : COAT);
  });
  const ruff = new SphereGeometry(0.22 * S, 6, 4); ruff.scale(0.95, 1.05, 0.92); ruff.translate(0, 0.04, 0.64);
  push(ruff, CREAM);
  const tail = new ConeGeometry(0.068 * S, 0.24 * S, 5); tail.rotateX(-0.92); tail.translate(0, 0.24, -0.84);
  push(tail, 0xf4efe6);

  // Four articulated two-segment galloping legs (vertex shader swings each around its hip socket).
  for (const [lx, hipY, hipZ, sign, pU, pL] of [
    [0.23, -0.14, 0.50, 1.0, -0.40, 0.16], [-0.23, -0.14, 0.50, 0.82, -0.18, 0.36],
    [0.24, -0.12, -0.50, -1.0, 0.42, -0.10], [-0.24, -0.12, -0.50, -0.82, 0.20, -0.22],
  ]) {
    const legAttr = [sign, hipY, hipZ];
    const kneeY = hipY - Math.cos(pU) * 0.62, kneeZ = hipZ - Math.sin(pU) * 0.62;
    const hoofY = kneeY - Math.cos(pL) * 0.52, hoofZ = kneeZ - Math.sin(pL) * 0.52;
    tube(lx, hipY, hipZ, lx, kneeY, kneeZ, 0.105, 0.075, 5, COAT, legAttr);
    tube(lx, kneeY, kneeZ, lx, hoofY, hoofZ, 0.070, 0.052, 5, DARK, legAttr);
    const hoof = new OctahedronGeometry(0.078, 0); hoof.scale(0.95, 0.72, 1.25); hoof.translate(lx, hoofY - 0.04, hoofZ);
    push(hoof, 0x221d1a, legAttr);
  }

  // Arched neck, head, snout, nose (aNose = 1 for bright red leader highlight), ears, eyes, antlers, harness.
  const neck = new CylinderGeometry(0.115 * S, 0.165 * S, 0.48 * S, 6, 1, true);
  neck.rotateX(0.42); neck.translate(0, 0.38, 0.76);
  push(neck, (_x, _y, z, _nx, _ny, _nz, out) => out.setHex(z > 0.84 ? CREAM : COAT));

  const skull = new SphereGeometry(0.148 * S, 6, 4); skull.scale(0.86, 0.92, 1.15); skull.translate(0, 0.74, 0.97);
  push(skull, COAT);

  const snout = new CylinderGeometry(0.068 * S, 0.105 * S, 0.25 * S, 5);
  snout.rotateX(Math.PI / 2 + 0.12); snout.translate(0, 0.68, 1.24);
  push(snout, 0x9e714c);

  const nose = new OctahedronGeometry(0.074 * S, 0); nose.translate(0, 0.67, 1.44);
  push(nose, 0x241916, NO_LEG, 1.0);

  const antlerTubes = [
    [0.09, 0.90, 0.92, 0.28, 1.24, 0.84, 0.038, 0.028],
    [0.28, 1.24, 0.84, 0.42, 1.48, 1.06, 0.028, 0.016],
    [0.18, 1.08, 0.88, 0.21, 1.20, 1.16, 0.022, 0.012],
    [0.28, 1.24, 0.84, 0.48, 1.54, 0.80, 0.022, 0.012],
    [0.35, 1.36, 0.96, 0.31, 1.58, 1.15, 0.018, 0.010],
  ];
  for (const s of [-1, 1]) {
    const ear = new ConeGeometry(0.048 * S, 0.18 * S, 4, 1, true);
    ear.rotateZ(s * -0.75); ear.rotateX(-0.35); ear.translate(s * 0.21, 0.90, 0.88);
    push(ear, DARK);
    const eye = new OctahedronGeometry(0.028 * S, 0); eye.translate(s * 0.145, 0.77, 1.10);
    push(eye, 0x161414);
    for (const [x0, y0, z0, x1, y1, z1, r0, r1] of antlerTubes) {
      tube(s * x0, y0, z0, s * x1, y1, z1, r0, r1, 4, BONE);
    }
  }

  const collar = new CylinderGeometry(0.22, 0.26, 0.14, 6, 1, true);
  collar.rotateX(0.42); collar.translate(0, 0.33, 0.74); push(collar, 0xc21e2e);
  const girth = new CylinderGeometry(0.43, 0.43, 0.16, 7, 1, true);
  girth.rotateX(Math.PI / 2); girth.scale(0.88, 1.0, 1.0); girth.translate(0, 0.0, 0.10); push(girth, 0xb81a28);
  const bell = new OctahedronGeometry(0.088, 0); bell.translate(0, 0.16, 0.95); push(bell, 0xf5cc52);

  return mergeParts(parts);
}

// ============================================================================
// 3. FAR LOW-DETAIL MERGED SILHOUETTE (<= 500 TRIS WITH GLOW, UNLIT, FOG OFF)
// ============================================================================
function buildFarSilhouetteGeometry() {
  const parts = [];
  const push = (g, hex) => parts.push(preparePart(g, hex));
  const tube = (ax, ay, az, bx, by, bz, r0, r1, segs, hex) => pushTube(parts, ax, ay, az, bx, by, bz, r0, r1, segs, hex);
  const oct = (r, x, y, z, hex, sx = 1, sy = 1, sz = 1) => {
    const g = new OctahedronGeometry(r, 0);
    if (sx !== 1 || sy !== 1 || sz !== 1) g.scale(sx, sy, sz);
    g.translate(x, y, z);
    push(g, hex);
  };

  for (const [w, h, d, y, z, rx, c] of [
    [2.15, 1.05, 4.90, 0.08, -0.35, 0, 0xc81c2c],
    [2.15, 1.30, 1.20, 0.65, -2.55, -0.26, 0xb61827],
    [2.15, 1.05, 1.10, 0.45, 2.20, 0.42, 0xd42232],
  ]) {
    const b = new BoxGeometry(w, h, d); if (rx) b.rotateX(rx); b.translate(0, y, z); push(b, c);
  }
  for (const s of [-1, 1]) {
    const rx = s * 1.06;
    tube(rx, -1.08, -3.20, rx, -1.08, 2.25, 0.095, 0.095, 3, 0xffd258);
    tube(rx, -1.08, 2.25, rx, 0.18, 3.12, 0.095, 0.080, 3, 0xffd258);
    tube(s * 0.78, 0.62, 2.20, s * 1.15, 0.60, 14.5, 0.05, 0.05, 3, 0xe8ba4e);
    tube(s * 1.15, 0.60, 14.5, 0, 0.84, 17.6, 0.05, 0.05, 3, 0xe8ba4e);
  }
  oct(0.74, 0, 0.88, 0.10, 0xde2030, 0.95, 1.30, 0.90);
  oct(0.42, 0, 1.24, 0.42, 0xfcfaf5);
  const hat = new ConeGeometry(0.38, 0.92, 4); hat.rotateX(-0.48); hat.translate(0, 1.92, -0.14); push(hat, 0xde2030);
  oct(0.18, 0.14, 1.90, -0.58, 0xfcfaf5);
  oct(1.06, 0, 0.86, -1.62, 0xa86f3e, 1.02, 0.95, 1.05);

  for (let i = 0; i < REINDEER_SLOTS.length; i++) {
    const [x, y, z, , leader] = REINDEER_SLOTS[i];
    oct(0.55, x, y, z, 0x82512e, 0.80, 0.86, 1.65);
    oct(0.36, x, y + 0.68, z + 1.02, 0x8d5a34, 0.74, 0.95, 1.40);
    tube(x, y - 0.14, z + 0.44, x, y - 0.96, z + 1.02, 0.18, 0.08, 3, 0x6b4122);
    tube(x, y - 0.12, z - 0.44, x, y - 0.96, z - 1.02, 0.18, 0.08, 3, 0x6b4122);
    for (const s of [-1, 1]) {
      const ant = new ConeGeometry(0.11, 0.76, 3, 1, true);
      ant.rotateZ(s * -0.45); ant.rotateX(0.18); ant.translate(x + s * 0.28, y + 1.24, z + 0.96);
      push(ant, 0xe8dcc4);
    }
    if (leader) oct(0.24, x, y + 0.68, z + 1.56, 0xff2218);
  }

  return mergeParts(parts);
}

// ============================================================================
// 4. NIGHT LIGHT TRAIL (CROSSED HORIZONTAL + VERTICAL RIBBONS, WORLD SPACE)
// ============================================================================
function buildTrailGeometry(sampleCount) {
  const posArr = new Float32Array(sampleCount * 4 * 3);
  const colArr = new Float32Array(sampleCount * 4 * 3);
  const idxArr = new Uint16Array((sampleCount - 1) * 12);

  for (let i = 0; i < sampleCount; i++) {
    const u = i / (sampleCount - 1);
    const fade = Math.pow(1 - u, 1.65);
    const r = fade, g = fade * (0.90 - 0.24 * u), b = fade * (0.60 - 0.36 * u);
    const h = i * 2, v = sampleCount * 2 + i * 2;
    for (const vi of [h, h + 1, v, v + 1]) {
      colArr[vi * 3] = r; colArr[vi * 3 + 1] = g; colArr[vi * 3 + 2] = b;
    }
  }
  let ptr = 0;
  for (const base of [0, sampleCount * 2]) {
    for (let i = 0; i < sampleCount - 1; i++) {
      const a = base + i * 2;
      idxArr[ptr++] = a; idxArr[ptr++] = a + 2; idxArr[ptr++] = a + 1;
      idxArr[ptr++] = a + 1; idxArr[ptr++] = a + 2; idxArr[ptr++] = a + 3;
    }
  }

  const geo = new BufferGeometry();
  const posAttr = new BufferAttribute(posArr, 3);
  posAttr.setUsage(DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('color', new BufferAttribute(colArr, 3));
  geo.setIndex(new BufferAttribute(idxArr, 1));
  return { geo, posArr, posAttr };
}

// ============================================================================
// PUBLIC EXPORT 1: SANTA SLEIGH + REINDEER VISUAL
// ============================================================================
export function createSantaVisual({ quality = 'high' } = {}) {
  const isLow = quality === 'low';
  const root = new Group();
  root.name = 'season:santa';

  const rig = new Group();
  rig.name = 'season:santa-rig';
  rig.rotation.order = 'YXZ';
  root.add(rig);

  const uTime = { value: 0 };
  const uNight = { value: 0 };
  const uLegAmp = { value: isLow ? 0.24 : 0.42 };

  const sleighGeo = buildSleighAndSantaGeometry();
  const sleighMat = makeNightLambert(uNight, 0.28, 'season_santa_sleigh_v1', { hasGlow: true });
  const sleighMesh = new Mesh(sleighGeo, sleighMat);
  sleighMesh.name = 'santa_sleigh';
  sleighMesh.castShadow = sleighMesh.receiveShadow = false;
  rig.add(sleighMesh);

  const reindeerGeo = buildReindeerGeometry();
  const instData = new Float32Array(REINDEER_SLOTS.length * 2);
  for (let i = 0; i < REINDEER_SLOTS.length; i++) {
    instData[i * 2] = REINDEER_SLOTS[i][3];
    instData[i * 2 + 1] = REINDEER_SLOTS[i][4];
  }
  reindeerGeo.setAttribute('aInstData', new InstancedBufferAttribute(instData, 2));

  const reindeerMat = new MeshLambertMaterial({ color: 0xffffff, vertexColors: true, fog: true });
  reindeerMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.uniforms.uNight = uNight;
    shader.uniforms.uLegAmp = uLegAmp;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec3 aLeg;\nattribute float aNose;\nattribute vec2 aInstData;\nuniform float uTime, uLegAmp;\nvarying float vRedNose;',
      )
      .replace(
        '#include <beginnormal_vertex>',
        '#include <beginnormal_vertex>\nfloat legAng = aLeg.x * sin(uTime * 5.2 + aInstData.x) * uLegAmp;\nif (abs(legAng) > 0.0001) { float lc = cos(legAng), ls = sin(legAng), ny0 = objectNormal.y, nz0 = objectNormal.z; objectNormal.y = ny0 * lc - nz0 * ls; objectNormal.z = ny0 * ls + nz0 * lc; }',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvRedNose = aNose * aInstData.y;\nif (abs(legAng) > 0.0001) { float lc = cos(legAng), ls = sin(legAng), dy = transformed.y - aLeg.y, dz = transformed.z - aLeg.z; transformed.y = aLeg.y + dy * lc - dz * ls; transformed.z = aLeg.z + dy * ls + dz * lc; }',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vRedNose;\nuniform float uNight;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * (0.14 + uNight * 0.24);\nif (vRedNose > 0.5) { diffuseColor.rgb = vec3(1.0, 0.14, 0.08); totalEmissiveRadiance = vec3(1.35, 0.14, 0.08); }',
      );
  };
  reindeerMat.customProgramCacheKey = () => 'season_santa_reindeer_v1';

  const reindeerMesh = new InstancedMesh(reindeerGeo, reindeerMat, REINDEER_SLOTS.length);
  reindeerMesh.name = 'santa_reindeer';
  reindeerMesh.castShadow = reindeerMesh.receiveShadow = reindeerMesh.frustumCulled = false;
  rig.add(reindeerMesh);

  const glowTex = createGlowTexture();
  const glowMat = new SpriteMaterial({
    map: glowTex, color: 0xffe49c, transparent: true, opacity: 0.12,
    blending: AdditiveBlending, depthWrite: false, fog: false,
  });
  const glowSprite = new Sprite(glowMat);
  glowSprite.name = 'santa_glow';
  glowSprite.position.set(0, 0.45, 0.5);
  glowSprite.scale.set(11.5, 11.5, 1);
  glowSprite.castShadow = glowSprite.receiveShadow = glowSprite.frustumCulled = false;
  rig.add(glowSprite);

  const trailSamples = isLow ? 14 : 28;
  const trailStepSq = isLow ? 1.8 * 1.8 : 0.9 * 0.9;
  const { geo: trailGeo, posArr: trailPosArr, posAttr: trailPosAttr } = buildTrailGeometry(trailSamples);
  const trailMat = new MeshBasicMaterial({
    color: 0xffffff, vertexColors: true, transparent: true, opacity: 0,
    blending: AdditiveBlending, depthWrite: false, side: DoubleSide, fog: false,
  });
  const trailMesh = new Mesh(trailGeo, trailMat);
  trailMesh.name = 'santa_trail';
  trailMesh.castShadow = trailMesh.receiveShadow = trailMesh.frustumCulled = false;
  trailMesh.visible = false;
  root.add(trailMesh);

  const farGeo = buildFarSilhouetteGeometry();
  const farMat = new MeshBasicMaterial({ color: 0xffffff, vertexColors: true, fog: false });
  const farMesh = new Mesh(farGeo, farMat);
  farMesh.name = 'santa_far';
  farMesh.castShadow = farMesh.receiveShadow = false;
  farMesh.visible = false;
  rig.add(farMesh);

  // Preallocated world-space trail buffers.
  const ringX = new Float32Array(trailSamples), ringY = new Float32Array(trailSamples), ringZ = new Float32Array(trailSamples);
  const ptX = new Float32Array(trailSamples), ptY = new Float32Array(trailSamples), ptZ = new Float32Array(trailSamples);
  let ringHead = 0, ringCount = 0;
  let isFar = false, farScale = 1, hasPrevTime = false, prevTimeSec = 0, smoothBank = 0, disposed = false;

  const ampBob = isLow ? 0.14 : 0.28, ampPitch = isLow ? 0.06 : 0.13;
  const ampSurge = isLow ? 0.06 : 0.13, ampYaw = isLow ? 0.02 : 0.04;

  function writeReindeerMatrices(timeVal) {
    _vScale.set(1, 1, 1);
    for (let i = 0; i < REINDEER_SLOTS.length; i++) {
      const slot = REINDEER_SLOTS[i];
      const w = timeVal * 5.2 + slot[3];
      _vPos.set(slot[0], slot[1] + Math.sin(w) * ampBob, slot[2] + Math.cos(w) * ampSurge);
      _e.set(Math.cos(w) * ampPitch, Math.sin(w * 0.5) * ampYaw, 0, 'YXZ');
      _q.setFromEuler(_e);
      _m4.compose(_vPos, _q, _vScale);
      reindeerMesh.setMatrixAt(i, _m4);
    }
    reindeerMesh.instanceMatrix.needsUpdate = true;
  }
  writeReindeerMatrices(0);

  function recordTrailSample(tx, ty, tz) {
    if (ringCount === 0) {
      ringX.fill(tx); ringY.fill(ty); ringZ.fill(tz);
      ringHead = 0; ringCount = 1;
      return;
    }
    const dx = tx - ringX[ringHead], dy = ty - ringY[ringHead], dz = tz - ringZ[ringHead];
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq > 1600) {
      ringX.fill(tx); ringY.fill(ty); ringZ.fill(tz);
      ringHead = 0; ringCount = 1;
      return;
    }
    if (dSq >= trailStepSq) {
      ringHead = (ringHead + 1) % trailSamples;
      ringX[ringHead] = tx; ringY[ringHead] = ty; ringZ[ringHead] = tz;
      if (ringCount < trailSamples) ringCount++;
    }
  }

  function rebuildTrailGeometry(tx, ty, tz, fwdX, fwdZ) {
    ptX[0] = tx; ptY[0] = ty; ptZ[0] = tz;
    for (let k = 1; k < trailSamples; k++) {
      const back = k - 1 < ringCount ? k - 1 : ringCount - 1;
      const idx = (ringHead - back + trailSamples) % trailSamples;
      ptX[k] = ringX[idx]; ptY[k] = ringY[idx]; ptZ[k] = ringZ[idx];
    }

    const vOff = trailSamples * 2;
    const invDen = 1 / (trailSamples - 1);
    for (let k = 0; k < trailSamples; k++) {
      const prev = k > 0 ? k - 1 : 0, next = k < trailSamples - 1 ? k + 1 : trailSamples - 1;
      let gx = ptX[prev] - ptX[next], gy = ptY[prev] - ptY[next], gz = ptZ[prev] - ptZ[next];
      const gLen = Math.hypot(gx, gy, gz);
      if (gLen > 1e-5) { gx /= gLen; gy /= gLen; gz /= gLen; } else { gx = fwdX; gy = 0; gz = fwdZ; }

      let rx = -gz, rz = gx;
      const rLen = Math.hypot(rx, rz);
      if (rLen > 1e-5) { rx /= rLen; rz /= rLen; } else { rx = 1; rz = 0; }

      const ux = -rz * gy, uy = rz * gx - rx * gz, uz = rx * gy;
      const u = k * invDen;
      const wH = 0.40 * (1 - u) * (1 - 0.30 * u), wV = wH * 0.72;
      const px = ptX[k], py = ptY[k], pz = ptZ[k];

      const hA = k * 6, hB = hA + 3;
      trailPosArr[hA] = px - rx * wH; trailPosArr[hA + 1] = py; trailPosArr[hA + 2] = pz - rz * wH;
      trailPosArr[hB] = px + rx * wH; trailPosArr[hB + 1] = py; trailPosArr[hB + 2] = pz + rz * wH;

      const vA = (vOff + k * 2) * 3, vB = vA + 3;
      trailPosArr[vA] = px - ux * wV; trailPosArr[vA + 1] = py - uy * wV; trailPosArr[vA + 2] = pz - uz * wV;
      trailPosArr[vB] = px + ux * wV; trailPosArr[vB + 1] = py + uy * wV; trailPosArr[vB + 2] = pz + uz * wV;
    }
    trailPosAttr.needsUpdate = true;
  }

  const nearMetrics = measureObjects([sleighMesh, reindeerMesh, glowSprite, trailMesh]);
  const farMetrics = measureObjects([farMesh, glowSprite]);
  const safety = countLightsAndShadows(root);
  const stats = Object.freeze({
    drawCallsNear: nearMetrics.drawCalls,
    trianglesNear: nearMetrics.triangles,
    drawCallsFar: farMetrics.drawCalls,
    trianglesFar: farMetrics.triangles,
    lights: safety.lights,
    shadowCasters: safety.shadowCasters,
  });

  function update(pose, timeSec, night, camPos) {
    if (disposed) return;

    const px = finiteOr(pose?.x, 0), py = finiteOr(pose?.y, 0), pz = finiteOr(pose?.z, 0);
    const heading = finiteOr(pose?.heading, 0), turn = finiteOr(pose?.turn, 0);
    const t = finiteOr(timeSec, 0), n = clamp(finiteOr(night, 0), 0, 1);

    // Bank into the turn, clamped to [-0.35, 0.35] rad and exponentially smoothed.
    // Facing +Z with +Y up: positive turn steers toward +X (left), which tilts the rig's up vector toward +X via rotation.z < 0.
    const targetBank = clamp(turn * 0.35, -0.35, 0.35);
    if (!hasPrevTime) {
      hasPrevTime = true; prevTimeSec = t; smoothBank = targetBank;
    } else {
      const rawDt = t - prevTimeSec;
      prevTimeSec = t;
      if (rawDt > 0) smoothBank += (targetBank - smoothBank) * (1 - Math.exp(-5.0 * (rawDt > 0.25 ? 0.25 : rawDt)));
    }

    rig.position.set(px, py, pz);
    rig.rotation.set(0, heading, smoothBank ? -smoothBank : 0);

    if (camPos && Number.isFinite(camPos.x) && Number.isFinite(camPos.y) && Number.isFinite(camPos.z)) {
      const dx = camPos.x - px, dy = camPos.y - py, dz = camPos.z - pz;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (!isFar && distSq >= LOD_FAR_SQ) isFar = true;
      else if (isFar && distSq <= LOD_NEAR_SQ) isFar = false;
      farScale = clamp(Math.sqrt(distSq) / 300, 1, 2.5);
    }

    uTime.value = t;
    uNight.value = n;

    // near, the glow is a soft halo behind the sleigh; far away it is what makes the dot in the sky findable
    glowMat.opacity = isFar ? 0.12 + n * 0.58 : 0.08 + n * 0.20;
    const glowSize = isFar ? (17 + n * 11) : (9 + n * 2);
    glowSprite.scale.set(glowSize, glowSize, 1);

    const fwdX = Math.sin(heading), fwdZ = Math.cos(heading);
    const tailX = px - fwdX * 3.1, tailY = py - 0.32, tailZ = pz - fwdZ * 3.1;
    recordTrailSample(tailX, tailY, tailZ);

    if (isFar) {
      sleighMesh.visible = reindeerMesh.visible = trailMesh.visible = false;
      farMesh.visible = true;
      // past 300 m the silhouette is drawn larger with distance (up to 2.5 times at 750 m), so it stays a shape
      // one can find in the day sky from the far end of campus instead of a few pixels
      farMesh.scale.setScalar(farScale);
    } else {
      farMesh.visible = false;
      sleighMesh.visible = reindeerMesh.visible = true;

      sleighMesh.position.y = Math.sin(t * 2.6) * (isLow ? 0.08 : 0.14);
      sleighMesh.rotation.set(
        Math.cos(t * 2.6) * (isLow ? 0.005 : 0.008),
        0,
        Math.sin(t * 1.95) * (isLow ? 0.014 : 0.026),
      );
      writeReindeerMatrices(t);

      const showTrail = n > 0.15;
      trailMesh.visible = showTrail;
      if (showTrail) {
        trailMat.opacity = clamp((n - 0.15) / 0.85, 0, 1) * 0.34;
        rebuildTrailGeometry(tailX, tailY, tailZ, fwdX, fwdZ);
      }
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    root.clear();
    if (root.parent) root.parent.remove(root);
    sleighGeo.dispose(); reindeerGeo.dispose(); trailGeo.dispose(); farGeo.dispose();
    sleighMat.dispose(); reindeerMat.dispose(); trailMat.dispose(); farMat.dispose(); glowMat.dispose();
    if (glowTex) glowTex.dispose();
  }

  return { root, update, stats, dispose };
}

// ============================================================================
// PUBLIC EXPORT 2: DAILY GIFT BOX, PARACHUTE & GROUND LIGHT BEAM
// ============================================================================
function buildGiftBoxGeometry() {
  const parts = [];
  const push = (g, col) => parts.push(preparePart(g, col));
  const GOLD_B = 0xf6cf55, GOLD_S = 0xdea930;

  const body = new BoxGeometry(1.14, 0.96, 1.14); body.translate(0, 0.48, 0);
  push(body, (_x, y, _z, _nx, _ny, _nz, out) => {
    out.setHex(0xa61523); _colB.setHex(0xd11e2f); out.lerp(_colB, clamp(y, 0, 1));
  });
  const lid = new BoxGeometry(1.22, 0.22, 1.22); lid.translate(0, 1.05, 0); push(lid, 0xd82132);
  for (const [w, d] of [[0.20, 1.25], [1.25, 0.20]]) {
    const r = new BoxGeometry(w, 1.18, d); r.translate(0, 0.59, 0); push(r, GOLD_B);
  }
  const knot = new OctahedronGeometry(0.12, 0); knot.scale(1.1, 0.82, 1.1); knot.translate(0, 1.22, 0); push(knot, GOLD_B);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const loop = new TorusGeometry(0.18, 0.052, 3, 5);
    loop.scale(1.25, 0.72, 0.88); loop.rotateZ(0.32); loop.rotateY(a);
    loop.translate(Math.cos(a) * 0.18, 1.30, -Math.sin(a) * 0.18);
    push(loop, i % 2 === 0 ? GOLD_B : GOLD_S);
  }
  for (const s of [-1, 1]) {
    const tail = new BoxGeometry(0.12, 0.03, 0.34);
    tail.rotateY(s * 0.42); tail.rotateX(0.16); tail.translate(s * 0.16, 1.19, 0.24);
    push(tail, GOLD_S);
  }
  return mergeParts(parts);
}

function buildParachuteGeometry() {
  const parts = [];
  const push = (g, col) => parts.push(preparePart(g, col));
  const canopyY = 2.65, canopyR = 1.45;
  const canopy = new SphereGeometry(canopyR, 12, 4, 0, Math.PI * 2, 0, Math.PI * 0.46);
  canopy.scale(1.0, 0.78, 1.0); canopy.translate(0, canopyY, 0);
  push(canopy, (x, _y, z, _nx, _ny, _nz, out) => {
    const gore = Math.floor(((Math.atan2(z, x) + Math.PI) / (Math.PI * 2)) * 12) % 2;
    out.setHex(gore === 0 ? 0xd21f2f : 0xf9f7f2);
  });
  const crown = new OctahedronGeometry(0.10, 0); crown.translate(0, canopyY + canopyR * 0.78, 0); push(crown, 0xf5cc52);

  const rimY = canopyY + Math.cos(Math.PI * 0.46) * canopyR * 0.78;
  const diag = Math.sin(Math.PI * 0.46) * canopyR * 0.96 * Math.SQRT1_2;
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    pushTube(parts, sx * 0.52, 1.15, sz * 0.52, sx * diag, rimY, sz * diag, 0.018, 0.018, 3, 0xf2e8d2);
  }
  return mergeParts(parts);
}

function buildGroundBeamGeometry() {
  const parts = [];
  const push = (g, col) => parts.push(preparePart(g, col));

  const outer = new CylinderGeometry(0.92, 0.62, 6.0, 10, 3, true); outer.translate(0, 3.05, 0);
  push(outer, (_x, y, _z, _nx, _ny, _nz, out) => {
    const h = clamp((y - 0.05) / 6.0, 0, 1);
    const k = clamp(h / 0.12, 0, 1) * Math.pow(1 - h, 1.85) * 0.72;
    out.setRGB(k, k * 0.78, k * 0.34);
  });
  const core = new CylinderGeometry(0.38, 0.24, 5.6, 8, 3, true); core.translate(0, 2.85, 0);
  push(core, (_x, y, _z, _nx, _ny, _nz, out) => {
    const h = clamp((y - 0.05) / 5.6, 0, 1);
    const k = clamp(h / 0.10, 0, 1) * Math.pow(1 - h, 1.65) * 0.95;
    out.setRGB(k, k * 0.92, k * 0.62);
  });
  const ring = new RingGeometry(0.62, 1.32, 12); ring.rotateX(-Math.PI / 2); ring.translate(0, 0.06, 0);
  push(ring, (x, _y, z, _nx, _ny, _nz, out) => {
    const f = clamp(1 - (Math.hypot(x, z) - 0.62) / 0.70, 0, 1);
    const k = f * f * 0.85;
    out.setRGB(k, k * 0.82, k * 0.38);
  });
  return mergeParts(parts);
}

export function createGiftVisual({ quality = 'high' } = {}) {
  const isLow = quality === 'low';
  const root = new Group();
  root.name = 'season:gift';

  const swayGroup = new Group();
  swayGroup.name = 'season:gift-sway';
  root.add(swayGroup);

  const uNight = { value: 0 };

  const boxGeo = buildGiftBoxGeometry();
  const boxMat = makeNightLambert(uNight, 0.30, 'season_gift_box_v1');
  const boxMesh = new Mesh(boxGeo, boxMat);
  boxMesh.name = 'gift_box';
  boxMesh.castShadow = boxMesh.receiveShadow = false;
  swayGroup.add(boxMesh);

  const chuteGeo = buildParachuteGeometry();
  const chuteMat = makeNightLambert(uNight, 0.26, 'season_gift_chute_v1', { side: DoubleSide });
  const chuteMesh = new Mesh(chuteGeo, chuteMat);
  chuteMesh.name = 'gift_parachute';
  chuteMesh.castShadow = chuteMesh.receiveShadow = false;
  swayGroup.add(chuteMesh);

  const beamGeo = buildGroundBeamGeometry();
  const beamMat = new MeshBasicMaterial({
    color: 0xffffff, vertexColors: true, transparent: true, opacity: 0.38,
    blending: AdditiveBlending, depthWrite: false, side: DoubleSide, fog: false,
  });
  const beamMesh = new Mesh(beamGeo, beamMat);
  beamMesh.name = 'gift_beam';
  beamMesh.castShadow = beamMesh.receiveShadow = false;
  beamMesh.visible = false;
  root.add(beamMesh);

  const fallMetrics = measureObjects([boxMesh, chuteMesh]);
  const landMetrics = measureObjects([boxMesh, beamMesh]);
  const stats = Object.freeze({
    drawCalls: Math.max(fallMetrics.drawCalls, landMetrics.drawCalls),
    triangles: Math.max(fallMetrics.triangles, landMetrics.triangles),
  });

  let disposed = false;

  function update(pos, fall, timeSec, night) {
    if (disposed) return;

    const px = finiteOr(pos?.x, 0), py = finiteOr(pos?.y, 0), pz = finiteOr(pos?.z, 0);
    const f = clamp(finiteOr(fall, 0), 0, 1);
    const t = finiteOr(timeSec, 0), n = clamp(finiteOr(night, 0), 0, 1);

    root.position.set(px, py, pz);
    uNight.value = n;

    if (f < 1) {
      chuteMesh.visible = true;
      beamMesh.visible = false;
      const taper = f > 0.92 ? (1 - f) / 0.08 : 1;
      const sway = (isLow ? 0.10 : 0.16) * taper;
      swayGroup.rotation.set(Math.cos(t * 1.45) * sway * 0.55, t * 0.32 * taper, Math.sin(t * 1.9) * sway);
    } else {
      chuteMesh.visible = false;
      beamMesh.visible = true;
      swayGroup.rotation.set(0, 0, 0);

      const pulse = 0.85 + 0.15 * Math.sin(t * 2.6);
      beamMat.opacity = (0.34 + n * 0.56) * pulse;
      const wScale = 0.96 + 0.06 * Math.sin(t * 2.6);
      const hScale = 0.97 + 0.05 * Math.sin(t * 1.8);
      beamMesh.scale.set(wScale, hScale, wScale);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    root.clear();
    if (root.parent) root.parent.remove(root);
    boxGeo.dispose(); chuteGeo.dispose(); beamGeo.dispose();
    boxMat.dispose(); chuteMat.dispose(); beamMat.dispose();
  }

  return { root, update, stats, dispose };
}
