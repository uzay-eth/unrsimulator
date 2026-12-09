// Procedural vertex-coloured geometries and one shared material for the Christmas wardrobe pieces.
// Every geometry is built once, cached, closed with outward normals, and fits inside a single draw group
// (docs/designs/wardrobe-christmas.md sections 3.2, 6 and 9).
import * as THREE from 'three';
import { SEASON_WEAR } from '../../shared/econ-season.js';
import { UNR_COLORS, UNR_WEAR } from '../../shared/econ-unr.js';
import { CLAW_WEAR } from '../../shared/quadfun.js';
import { GOLEM_WEAR } from '../../shared/golem.js';

const COLOR_BY_ACC = new Map([...SEASON_WEAR, ...UNR_WEAR, ...CLAW_WEAR, ...GOLEM_WEAR].map((it) => [it.acc, it.color]));
const _c = new THREE.Color();
const _c2 = new THREE.Color();

/** Main sRGB hex colour for an accessory id, read directly from shared/econ-season.js. */
export function accessoryColor(accId) {
  return COLOR_BY_ACC.get(accId) ?? 0xffffff;
}

function rgbOf(hex, shade = 1) {
  _c.setHex(hex);
  if (shade !== 1) _c.multiplyScalar(shade);
  return [
    Math.min(1, Math.max(0, _c.r)),
    Math.min(1, Math.max(0, _c.g)),
    Math.min(1, Math.max(0, _c.b)),
  ];
}

function lerpRgb(hexA, hexB, t) {
  _c.setHex(hexA).lerp(_c2.setHex(hexB), Math.min(1, Math.max(0, t)));
  return [_c.r, _c.g, _c.b];
}

/** Merge colored indexed/non-indexed sub-geometries into one single-group indexed BufferGeometry and dispose inputs. */
function mergeParts(parts) {
  const pos = [], nor = [], col = [], idx = [];
  let base = 0;
  for (const g of parts) {
    const p = g.getAttribute('position');
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const n = g.getAttribute('normal');
    const c = g.getAttribute('color');
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      col.push(c.getX(i), c.getY(i), c.getZ(i));
    }
    if (g.index) {
      for (let i = 0; i < g.index.count; i++) idx.push(base + g.index.getX(i));
    } else {
      for (let i = 0; i < p.count; i++) idx.push(base + i);
    }
    base += p.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  out.setIndex(idx);
  out.addGroup(0, idx.length, 0);
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

/**
 * Closed swept tube along a 3D spine of stations: `{ p: [x,y,z], rx, ry, col }`.
 * Uses parallel transport so curved tubes (Santa hat, antlers, curled elf toes) never twist.
 * `capBase` and `capTip` close the open ends cleanly; `tipPoint` closes the last ring to a single vertex.
 */
function buildTube(stations, sides, opts = {}) {
  const { capBase = false, tipPoint = null, colorAt = null, wobble = null } = opts;
  const nS = stations.length;
  const pts = stations.map((s) => new THREE.Vector3(s.p[0], s.p[1], s.p[2]));
  const tangents = pts.map((_, k) => {
    const a = pts[Math.max(0, k - 1)];
    const b = pts[Math.min(nS - 1, k + 1)];
    return b.clone().sub(a).normalize();
  });

  // Initial perpendicular frame (N, B) with N x B = T (right-handed).
  const N = [], B = [];
  const upRef = Math.abs(tangents[0].y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  let n0 = new THREE.Vector3().crossVectors(upRef, tangents[0]).normalize();
  let b0 = new THREE.Vector3().crossVectors(tangents[0], n0).normalize();
  // Ensure N x B = T: since B = T x N, N x B = N x (T x N) = T!
  N.push(n0);
  B.push(b0);
  const qRot = new THREE.Quaternion();
  for (let k = 1; k < nS; k++) {
    qRot.setFromUnitVectors(tangents[k - 1], tangents[k]);
    n0 = n0.clone().applyQuaternion(qRot);
    // Re-orthogonalize against tangents[k].
    n0.addScaledVector(tangents[k], -n0.dot(tangents[k])).normalize();
    b0 = new THREE.Vector3().crossVectors(tangents[k], n0).normalize();
    N.push(n0);
    B.push(b0);
  }

  const pos = [], col = [], idx = [];
  const stride = sides + 1;
  const v = new THREE.Vector3();
  for (let k = 0; k < nS; k++) {
    const st = stations[k];
    const rx = st.rx;
    const ry = st.ry ?? st.rx;
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const w = wobble ? wobble(k, a) : 1;
      v.copy(pts[k])
        .addScaledVector(N[k], ca * rx * w)
        .addScaledVector(B[k], sa * ry * w);
      pos.push(v.x, v.y, v.z);
      const c = colorAt ? colorAt(k, i, a, v) : st.col;
      col.push(c[0], c[1], c[2]);
    }
  }
  for (let k = 0; k < nS - 1; k++) {
    for (let i = 0; i < sides; i++) {
      const a = k * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      // N x B = T -> outward normal at a=0 is +N = (dP/da) x (dP/dt) -> (a, b, c) faces outward.
      idx.push(a, b, c, b, d, c);
    }
  }

  if (capBase) {
    const centerIdx = pos.length / 3;
    const st = stations[0];
    const c = colorAt ? colorAt(0, 0, 0, pts[0]) : st.col;
    pos.push(pts[0].x, pts[0].y, pts[0].z);
    col.push(c[0], c[1], c[2]);
    for (let i = 0; i < sides; i++) {
      // Base faces -T -> reverse winding.
      idx.push(centerIdx, i + 1, i);
    }
  }

  if (tipPoint) {
    const tipIdx = pos.length / 3;
    const tp = new THREE.Vector3(tipPoint[0], tipPoint[1], tipPoint[2]);
    const st = stations[nS - 1];
    const c = colorAt ? colorAt(nS - 1, 0, 0, tp) : st.col;
    pos.push(tp.x, tp.y, tp.z);
    col.push(c[0], c[1], c[2]);
    const ringStart = (nS - 1) * stride;
    for (let i = 0; i < sides; i++) {
      idx.push(ringStart + i, ringStart + i + 1, tipIdx);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Weld seam normals across i=0 and i=sides on each ring.
  const nor = g.getAttribute('normal');
  const nv = new THREE.Vector3();
  for (let k = 0; k < nS; k++) {
    const a = k * stride, b = a + sides;
    nv.set(nor.getX(a) + nor.getX(b), nor.getY(a) + nor.getY(b), nor.getZ(a) + nor.getZ(b)).normalize();
    nor.setXYZ(a, nv.x, nv.y, nv.z);
    nor.setXYZ(b, nv.x, nv.y, nv.z);
  }
  return g;
}

/**
 * Closed rotational lathe band around the Y axis (front -z, right +x, up +y).
 * `profile`: array of `[radius, y, rgb]`. Winding faces outward when profile ascends along outer wall.
 */
function buildLathe(profile, cols, opts = {}) {
  const { radiusFn = null, colorFn = null, flip = false, capTop = null } = opts;
  const rows = profile.length - 1;
  const pos = [], col = [], idx = [];
  const stride = cols + 1;
  for (let j = 0; j <= rows; j++) {
    const [r0, y0, c0] = profile[j];
    for (let i = 0; i <= cols; i++) {
      const a = (i / cols) * Math.PI * 2;
      const r = radiusFn ? radiusFn(r0, y0, a, j, i) : r0;
      const x = Math.sin(a) * r;
      const z = -Math.cos(a) * r;
      pos.push(x, y0, z);
      const c = colorFn ? colorFn(j, i, a, y0, c0) : c0;
      col.push(c[0], c[1], c[2]);
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * stride + i, b = a + 1, c = a + stride, d = c + 1;
      if (flip) idx.push(a, b, c, b, d, c);
      else idx.push(a, c, b, b, c, d);
    }
  }
  if (capTop) {
    const topIdx = pos.length / 3;
    pos.push(0, capTop.y, 0);
    col.push(capTop.col[0], capTop.col[1], capTop.col[2]);
    const ring = rows * stride;
    for (let i = 0; i < cols; i++) {
      if (flip) idx.push(ring + i, ring + i + 1, topIdx);
      else idx.push(ring + i, topIdx, ring + i + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const nor = g.getAttribute('normal');
  const nv = new THREE.Vector3();
  for (let j = 0; j <= rows; j++) {
    const a = j * stride, b = a + cols;
    nv.set(nor.getX(a) + nor.getX(b), nor.getY(a) + nor.getY(b), nor.getZ(a) + nor.getZ(b)).normalize();
    nor.setXYZ(a, nv.x, nv.y, nv.z);
    nor.setXYZ(b, nv.x, nv.y, nv.z);
  }
  return g;
}

/** Fluffy pom-pom built from a subdivided icosahedron (80 triangles) with smooth plush normals and soft shading. */
function buildPom(radius, cx, cy, cz, topHex = 0xf7f5f0, botHex = 0xdad6ce) {
  const g = new THREE.IcosahedronGeometry(radius, 1);
  g.deleteAttribute('uv');
  const p = g.getAttribute('position');
  const col = new Float32Array(p.count * 3);
  const nor = new Float32Array(p.count * 3);
  const nv = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // Subtle plush wobble so the pom reads as soft yarn rather than a hard sphere.
    const w = 1 + 0.045 * Math.sin(x * 26 + y * 19) * Math.cos(z * 23);
    const rx = x * w, ry = y * w, rz = z * w;
    p.setXYZ(i, rx + cx, ry + cy, rz + cz);
    nv.set(rx, ry, rz).normalize();
    nor[i * 3] = nv.x;
    nor[i * 3 + 1] = nv.y;
    nor[i * 3 + 2] = nv.z;
    const t = Math.min(1, Math.max(0, (y / radius) * 0.5 + 0.5));
    const rgb = lerpRgb(botHex, topHex, t);
    col[i * 3] = rgb[0];
    col[i * 3 + 1] = rgb[1];
    col[i * 3 + 2] = rgb[2];
  }
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/**
 * Santa Hat in hat unit frame (rim unit circle at y = 0, front -z, right +x, up +y).
 * Plump white faux-fur brim, red fleece cone staying outside the 0.90 pressed-hair dome and flopping to +x,
 * and a fluffy white pom dangling past the right ear.
 */
function buildSantaHat() {
  const redHex = accessoryColor('santa-hat');
  const furTop = rgbOf(0xf7f5f0);
  const furMid = rgbOf(0xeeebe3);
  const furBot = rgbOf(0xd6d1c7);

  // 1. Plush closed white fur brim (16 x 5 x 2 = 160 triangles).
  const brimProfile = [
    [0.98, 0.28, furMid],
    [0.97, -0.05, furBot],
    [1.11, -0.09, furBot],
    [1.18, 0.06, furTop],
    [1.15, 0.25, furTop],
    [0.98, 0.28, furMid],
  ];
  const brim = buildLathe(brimProfile, 16, {
    radiusFn: (r, y, a, j) => (j >= 2 && j <= 4 ? r * (1 + 0.025 * Math.sin(a * 7 + j * 1.4)) : r),
  });

  // 2. Floppy red cone (7 segments x 14 sides x 2 + 14 tip = 210 triangles).
  // Lower stations stay well outside the radius-0.90 pressed-hair hemisphere so zero hair pokes through.
  const stations = [
    { p: [0.00, 0.16, 0.00], rx: 1.05, ry: 1.05, col: rgbOf(redHex, 0.86) },
    { p: [0.02, 0.46, 0.01], rx: 1.01, ry: 1.01, col: rgbOf(redHex, 0.96) },
    { p: [0.06, 0.76, 0.03], rx: 0.91, ry: 0.91, col: rgbOf(redHex, 1.02) },
    { p: [0.20, 1.06, 0.08], rx: 0.75, ry: 0.73, col: rgbOf(redHex, 1.06) },
    { p: [0.50, 1.33, 0.13], rx: 0.55, ry: 0.52, col: rgbOf(redHex, 1.04) },
    { p: [0.92, 1.38, 0.18], rx: 0.37, ry: 0.35, col: rgbOf(redHex, 0.98) },
    { p: [1.28, 1.14, 0.20], rx: 0.23, ry: 0.22, col: rgbOf(redHex, 0.92) },
    { p: [1.46, 0.78, 0.18], rx: 0.11, ry: 0.11, col: rgbOf(redHex, 0.88) },
  ];
  const cone = buildTube(stations, 14, {
    tipPoint: [1.50, 0.64, 0.16],
    colorAt: (k, _i, _a, v) => {
      // Gentle shading in the underside of the flop crease for fabric depth.
      const crease = k >= 4 && k <= 6 && v.y < stations[k].p[1] ? 0.84 : 1.0;
      const base = stations[k].col;
      return [base[0] * crease, base[1] * crease, base[2] * crease];
    },
  });

  // 3. Fluffy white pom at the flopped tip (80 triangles).
  const pom = buildPom(0.32, 1.54, 0.58, 0.16);

  return mergeParts([brim, cone, pom]);
}

/**
 * Snowflake Beanie in hat unit frame: royal blue ribbed cuff, crisp white band with winter diamond stripe,
 * blue knitted dome staying outside the pressed-hair hemisphere, and a snowy white pom on top.
 */
function buildSnowBeanie() {
  const blueHex = accessoryColor('snow-beanie');
  const blueMain = rgbOf(blueHex, 1.0);
  const blueDeep = rgbOf(blueHex, 0.82);
  const blueUnder = rgbOf(blueHex, 0.68);
  const blueHi = rgbOf(blueHex, 1.08);
  const whiteTop = rgbOf(0xf4f7fb);
  const whiteSoft = rgbOf(0xe4eaf2);
  const COLS = 18;

  // Dome radius stays strictly outside the 0.90 pressed-hair hemisphere on every body.
  const domeR = (y) => 1.045 * Math.pow(Math.max(0.001, 1 - Math.pow(Math.min(0.999, y / 1.10), 2.35)), 1 / 2.35);

  // 1. Folded blue ribbed cuff (18 x 5 x 2 = 180 triangles, closed top ledge into the band).
  const cuffProfile = [
    [0.98, 0.29, blueDeep],
    [0.97, -0.05, blueUnder],
    [1.09, -0.04, blueDeep],
    [1.12, 0.14, blueMain],
    [1.06, 0.30, blueDeep],
    [0.98, 0.29, blueDeep],
  ];
  const cuff = buildLathe(cuffProfile, COLS, {
    radiusFn: (r, _y, a, j) => (j >= 2 && j <= 3 ? r * (1 + 0.018 * Math.cos(a * 9)) : r),
  });

  // 2. Crisp snowy white knit band with subtle ribbing (18 x 3 x 2 = 108 triangles).
  const bandProfile = [
    [domeR(0.28) * 1.025, 0.28, whiteSoft],
    [domeR(0.37) * 1.032, 0.37, whiteTop],
    [domeR(0.47) * 1.030, 0.47, whiteTop],
    [domeR(0.56) * 1.020, 0.56, whiteSoft],
  ];
  const band = buildLathe(bandProfile, COLS, {
    radiusFn: (r, _y, a, j) => (j >= 1 && j <= 2 ? r * (1 + 0.012 * Math.cos(a * 9)) : r),
  });

  // 3. Upper royal blue knit dome (18 x 4 x 2 + 18 cap = 162 triangles).
  const domeProfile = [
    [domeR(0.56), 0.56, blueMain],
    [domeR(0.72), 0.72, blueMain],
    [domeR(0.86), 0.86, blueHi],
    [domeR(0.98), 0.98, blueHi],
    [domeR(1.06), 1.06, blueHi],
  ];
  const dome = buildLathe(domeProfile, COLS, {
    radiusFn: (r, _y, a, j) => r * (1 + 0.010 * Math.cos(a * 9) * (1 - j / 4)),
    capTop: { y: 1.11, col: blueHi },
  });

  // 4. Plump snowy white pom on top (80 triangles).
  const pom = buildPom(0.35, 0, 1.27, 0.02, 0xf8fafd, 0xd8e0ea);

  return mergeParts([cuff, band, dome, pom]);
}

/**
 * Reindeer Antlers in hat unit frame (presses no hair): brown headband arch over the crown,
 * two tall branched antlers with lighter tan tips, and two small reindeer ears with festive red inner faces.
 */
function buildAntlers() {
  const antlerHex = accessoryColor('antlers');
  const tipHex = 0xc29a6c;
  const bandCol = rgbOf(antlerHex, 0.74);
  const earOuter = rgbOf(antlerHex, 0.92);
  const earInner = rgbOf(0xc82428);

  const parts = [];

  // 1. Brown headband arch over the crown (12 segments x 4 sides x 2 + 2 x 4 caps = 104 triangles).
  // N lies along +z (band width front-to-back), B lies radially (band thickness).
  const archStations = [];
  const archSteps = 12;
  for (let k = 0; k <= archSteps; k++) {
    const t = k / archSteps;
    const a = (-0.04 + 1.08 * t) * Math.PI;
    archStations.push({
      p: [Math.cos(a) * 1.01, 0.04 + Math.sin(a) * 0.99, -0.04],
      rx: 0.13,
      ry: 0.062,
      col: bandCol,
    });
  }
  parts.push(buildTube(archStations, 4, { capBase: true, tipPoint: archStations[archSteps].p }));

  // 2. Left (-1) and right (+1) branched antlers (2 x 115 = 230 triangles).
  for (const s of [-1, 1]) {
    // Main curved antler beam (5 segments x 5 sides x 2 + 5 tip = 55 triangles).
    const mainStations = [
      { p: [s * 0.44, 0.91, -0.04], rx: 0.130, col: lerpRgb(antlerHex, tipHex, 0.00) },
      { p: [s * 0.68, 1.30, -0.03], rx: 0.112, col: lerpRgb(antlerHex, tipHex, 0.12) },
      { p: [s * 0.96, 1.72,  0.02], rx: 0.095, col: lerpRgb(antlerHex, tipHex, 0.28) },
      { p: [s * 1.24, 2.12,  0.08], rx: 0.078, col: lerpRgb(antlerHex, tipHex, 0.48) },
      { p: [s * 1.48, 2.48,  0.14], rx: 0.058, col: lerpRgb(antlerHex, tipHex, 0.72) },
      { p: [s * 1.62, 2.74,  0.17], rx: 0.036, col: lerpRgb(antlerHex, tipHex, 0.92) },
    ];
    parts.push(buildTube(mainStations, 5, { tipPoint: [s * 1.66, 2.84, 0.18] }));

    // Lower forward brow tine (2 segments x 4 sides x 2 + 4 tip = 20 triangles).
    const browStations = [
      { p: [s * 0.78, 1.46, -0.02], rx: 0.082, col: lerpRgb(antlerHex, tipHex, 0.20) },
      { p: [s * 0.64, 1.80, -0.26], rx: 0.058, col: lerpRgb(antlerHex, tipHex, 0.58) },
      { p: [s * 0.54, 2.08, -0.44], rx: 0.034, col: lerpRgb(antlerHex, tipHex, 0.92) },
    ];
    parts.push(buildTube(browStations, 4, { tipPoint: [s * 0.50, 2.17, -0.49] }));

    // Upper inward crown tine (2 segments x 4 sides x 2 + 4 tip = 20 triangles).
    const crownStations = [
      { p: [s * 1.24, 2.12,  0.08], rx: 0.070, col: lerpRgb(antlerHex, tipHex, 0.45) },
      { p: [s * 1.10, 2.52,  0.00], rx: 0.050, col: lerpRgb(antlerHex, tipHex, 0.72) },
      { p: [s * 0.96, 2.82, -0.07], rx: 0.030, col: lerpRgb(antlerHex, tipHex, 0.95) },
    ];
    parts.push(buildTube(crownStations, 4, { tipPoint: [s * 0.92, 2.91, -0.09] }));

    // Outer mid fork tine (2 segments x 4 sides x 2 + 4 tip = 20 triangles).
    const outerStations = [
      { p: [s * 1.08, 1.88,  0.04], rx: 0.068, col: lerpRgb(antlerHex, tipHex, 0.35) },
      { p: [s * 1.44, 2.12,  0.14], rx: 0.048, col: lerpRgb(antlerHex, tipHex, 0.68) },
      { p: [s * 1.72, 2.30,  0.22], rx: 0.028, col: lerpRgb(antlerHex, tipHex, 0.95) },
    ];
    parts.push(buildTube(outerStations, 4, { tipPoint: [s * 1.80, 2.36, 0.25] }));

    // Small reindeer ear on headband outside the antler base (3 segments x 6 sides x 2 + 6 base + 6 tip = 48 triangles).
    // N lies along z (ear thickness front-to-back), B lies across the ear's broad leaf face.
    const earStations = [
      { p: [s * 0.76, 0.68, -0.04], rx: 0.055, ry: 0.10, col: earOuter },
      { p: [s * 1.04, 0.84, -0.03], rx: 0.075, ry: 0.18, col: earOuter },
      { p: [s * 1.32, 1.00, -0.02], rx: 0.065, ry: 0.15, col: earOuter },
      { p: [s * 1.50, 1.11, -0.01], rx: 0.035, ry: 0.07, col: earOuter },
    ];
    parts.push(buildTube(earStations, 6, {
      capBase: true,
      tipPoint: [s * 1.58, 1.16, -0.01],
      colorAt: (k, _i, _a, v) => (k >= 1 && k <= 2 && v.z < earStations[k].p[2] - 0.02 ? earInner : earOuter),
    }));
  }

  return mergeParts(parts);
}

/**
 * Elf Shoe curled toe with gold jingle bell (metres, origin at shoe front tip, -z forward, +y up).
 * Strictly <= 120 triangles per foot (108 triangles: 72 curled toe + 36 gold bell); shared by both feet.
 */
function buildElfShoeToe() {
  const greenHex = accessoryColor('elf-shoes');
  const greenTop = rgbOf(greenHex, 1.08);
  const greenMid = rgbOf(greenHex, 0.96);
  const greenSole = rgbOf(greenHex, 0.60);

  // 1. Curled green toe cone (5 segments x 6 sides x 2 + 6 base + 6 tip = 72 triangles).
  const stations = [
    { p: [0, 0.020,  0.032], rx: 0.036, ry: 0.022, col: greenMid },
    { p: [0, 0.017, -0.008], rx: 0.029, ry: 0.018, col: greenMid },
    { p: [0, 0.023, -0.048], rx: 0.022, ry: 0.015, col: greenTop },
    { p: [0, 0.043, -0.076], rx: 0.015, ry: 0.012, col: greenTop },
    { p: [0, 0.069, -0.075], rx: 0.010, ry: 0.009, col: greenTop },
    { p: [0, 0.087, -0.056], rx: 0.005, ry: 0.005, col: greenTop },
  ];
  const toe = buildTube(stations, 6, {
    capBase: true,
    tipPoint: [0, 0.089, -0.051],
    colorAt: (k, _i, _a, v) => (v.y < stations[k].p[1] - 0.006 ? greenSole : stations[k].col),
  });

  // 2. Gleaming gold jingle bell at the curled tip (6 x 4 SphereGeometry = 36 triangles).
  const bell = new THREE.SphereGeometry(0.018, 6, 4);
  bell.deleteAttribute('uv');
  bell.translate(0, 0.086, -0.050);
  const bp = bell.getAttribute('position');
  const bcol = new Float32Array(bp.count * 3);
  for (let i = 0; i < bp.count; i++) {
    const dy = (bp.getY(i) - 0.086) / 0.018;
    const rgb = dy < -0.75 ? rgbOf(0x6b4a0a) : lerpRgb(0xcf941c, 0xffdc52, Math.min(1, Math.max(0, dy * 0.5 + 0.55)));
    bcol[i * 3] = rgb[0];
    bcol[i * 3 + 1] = rgb[1];
    bcol[i * 3 + 2] = rgb[2];
  }
  bell.setAttribute('color', new THREE.BufferAttribute(bcol, 3));

  return mergeParts([toe, bell]);
}

/**
 * UNR Varsity Baseball Cap in hat unit frame (rim unit circle at y = 0, front -z, right +x, up +y).
 * UNR navy blue 6-panel crown staying strictly outside the 0.90 pressed-hair hemisphere, crisp silver-white trim
 * band and front accent bar, silver top button, and a closed curved deep-navy visor with silver-white edge piping.
 */
function buildUnrCap() {
  const blueHex = accessoryColor('unr-cap');
  const navyMain = rgbOf(blueHex, 1.0);
  const navyHi = rgbOf(blueHex, 1.14);
  const navyDeep = rgbOf(UNR_COLORS.navy, 0.96);
  const navyUnder = rgbOf(UNR_COLORS.navy, 0.72);
  const silver = rgbOf(0xd2dae2);
  const white = rgbOf(UNR_COLORS.white);
  const COLS = 16;

  // Crown stays well outside the 0.90 pressed-hair hemisphere across all 16 bodies.
  const crownR = (y) => 1.045 * Math.pow(Math.max(0.001, 1 - Math.pow(Math.min(0.999, y / 1.08), 2.55)), 1 / 2.55);

  // 1. Closed 6-panel UNR navy crown with crisp silver-white sweatband trim & subtle panel seams (272 triangles).
  const crownProfile = [
    [0.001, 0.14, navyUnder],
    [0.95, 0.14, navyUnder],
    [0.98, -0.04, navyUnder],
    [1.06, -0.04, navyDeep],
    [1.06, 0.10, white],
    [crownR(0.24), 0.24, navyMain],
    [crownR(0.50), 0.50, navyMain],
    [crownR(0.76), 0.76, navyHi],
    [crownR(0.96), 0.96, navyHi],
  ];
  const crown = buildLathe(crownProfile, COLS, {
    radiusFn: (r, y, a, j) => {
      if (j < 3) return r;
      const front = Math.max(0, Math.cos(a));
      return r * (1 + 0.025 * front * Math.min(1, Math.max(0, y)));
    },
    colorFn: (j, _i, a, _y, c0) => {
      if (j === 4) return white;
      if (j >= 5 && j <= 6) {
        // Clean front varsity silver stripe accent (no logos or text)
        const front = Math.cos(a);
        if (front > 0.86 && j === 6) return silver;
        const seam = Math.abs(Math.sin(a * 3)) < 0.12 ? 0.90 : 1.0;
        return [c0[0] * seam, c0[1] * seam, c0[2] * seam];
      }
      return c0;
    },
    capTop: { y: 1.07, col: navyHi },
  });

  // 2. Silver-white top button (20 triangles, closed).
  const btn = new THREE.IcosahedronGeometry(0.09, 0);
  btn.deleteAttribute('uv');
  btn.scale(1, 0.45, 1);
  btn.translate(0, 1.085, 0);
  const bp = btn.getAttribute('position');
  const bcol = new Float32Array(bp.count * 3);
  for (let i = 0; i < bp.count; i++) {
    bcol[i * 3] = white[0];
    bcol[i * 3 + 1] = white[1];
    bcol[i * 3 + 2] = white[2];
  }
  btn.setAttribute('color', new THREE.BufferAttribute(bcol, 3));
  btn.computeVertexNormals();

  // 3. Closed solid curved visor projecting forward (-z): deep navy top, silver-white edge piping, silver underside.
  const vCols = 12;
  const vRows = 3;
  const A = 1.08;
  const LEN = 0.84;
  const THICK = 0.042;
  const vPos = [];
  const vCol = [];
  const vIdx = [];
  const stride = vCols + 1;
  const evalVisor = (s, t, lift) => {
    const a = (s * 2 - 1) * A;
    const reach = LEN * Math.pow(Math.max(0, Math.cos((a * Math.PI) / (2 * A))), 0.62);
    const x = Math.sin(a) * (1.00 + 0.05 * t);
    const z = -Math.cos(a) * 0.99 - reach * t;
    const y = 0.00 + lift - 0.14 * t - 0.10 * x * x * (0.35 + 0.65 * t);
    return [x, y, z];
  };
  // Top grid (0 .. (vRows+1)*stride - 1) and bottom grid right after.
  const topOff = 0;
  const botOff = (vRows + 1) * stride;
  for (let side = 0; side < 2; side++) {
    const isTop = side === 0;
    for (let j = 0; j <= vRows; j++) {
      const t = j / vRows;
      for (let i = 0; i <= vCols; i++) {
        const s = i / vCols;
        const p = evalVisor(s, t, isTop ? THICK : 0);
        vPos.push(p[0], p[1], p[2]);
        const c = j === vRows ? white : (isTop ? navyDeep : silver);
        vCol.push(c[0], c[1], c[2]);
      }
    }
  }
  // Top face (+y outward) and bottom face (-y outward).
  for (let j = 0; j < vRows; j++) {
    for (let i = 0; i < vCols; i++) {
      const ta = topOff + j * stride + i, tb = ta + 1, tc = ta + stride, td = tc + 1;
      vIdx.push(ta, tb, tc, tb, td, tc);
      const ba = botOff + j * stride + i, bb = ba + 1, bc = ba + stride, bd = bc + 1;
      vIdx.push(ba, bc, bb, bb, bc, bd);
    }
  }
  // Front rim edge (j = vRows, outward -z) and back seam inside crown (j = 0, outward +z).
  for (let i = 0; i < vCols; i++) {
    const tf0 = topOff + vRows * stride + i, tf1 = tf0 + 1;
    const bf0 = botOff + vRows * stride + i, bf1 = bf0 + 1;
    vIdx.push(bf0, tf0, bf1, tf0, tf1, bf1);
    const tk0 = topOff + i, tk1 = tk0 + 1;
    const bk0 = botOff + i, bk1 = bk0 + 1;
    vIdx.push(bk0, bk1, tk0, tk0, bk1, tk1);
  }
  // Right edge (i = vCols, outward +x) and left edge (i = 0, outward -x).
  for (let j = 0; j < vRows; j++) {
    const tr0 = topOff + j * stride + vCols, tr1 = tr0 + stride;
    const br0 = botOff + j * stride + vCols, br1 = br0 + stride;
    vIdx.push(br0, br1, tr0, tr0, br1, tr1);
    const tl0 = topOff + j * stride, tl1 = tl0 + stride;
    const bl0 = botOff + j * stride, bl1 = bl0 + stride;
    vIdx.push(bl0, tl0, bl1, tl0, tl1, bl1);
  }
  const visor = new THREE.BufferGeometry();
  visor.setAttribute('position', new THREE.Float32BufferAttribute(vPos, 3));
  visor.setAttribute('color', new THREE.Float32BufferAttribute(vCol, 3));
  visor.setIndex(vIdx);
  visor.computeVertexNormals();

  return mergeParts([crown, btn, visor]);
}

function solidBox(w, h, d, cx, cy, cz, rgb, rotY = 0, rotZ = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.deleteAttribute('uv');
  if (rotZ) g.rotateZ(rotZ);
  if (rotY) g.rotateY(rotY);
  g.translate(cx, cy, cz);
  const p = g.getAttribute('position');
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    col[i * 3] = rgb[0]; col[i * 3 + 1] = rgb[1]; col[i * 3 + 2] = rgb[2];
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * Tiny Paper Crown (Claw Machine keepsake hat): 6-pointed folded gold party crown perched cleanly on the crown
 * with tiny Nevada navy & ruby accent gems around the band.
 */
function buildClawCrown() {
  const goldHex = accessoryColor('claw-crown');
  const goldMain = rgbOf(goldHex, 1.0);
  const goldHi = rgbOf(goldHex, 1.15);
  const goldIn = rgbOf(goldHex, 0.72);
  const navy = rgbOf(0x163a70);
  const ruby = rgbOf(0xc83044);
  const COLS = 18;
  // Thick closed cylindrical ring whose top rim rises and dips into 6 crisp crown peaks.
  const profile = [
    [0.82, 0.24, goldIn],
    [0.86, 0.74, goldIn],
    [0.98, 0.78, goldHi],
    [0.98, 0.24, goldMain],
    [0.82, 0.24, goldIn],
  ];
  const band = buildLathe(profile, COLS, {
    radiusFn: (r, _y, a, j) => {
      if (j === 1 || j === 2) return r * (1.03 + 0.04 * Math.cos(a * 6));
      return r;
    },
    colorFn: (j, _i, a, _y, c0) => {
      if (j === 2 && Math.cos(a * 6) > 0.6) return goldHi;
      if (j === 3 && Math.cos(a * 6) > 0.85) return Math.sin(a * 3) >= 0 ? navy : ruby;
      return c0;
    },
    flip: true,
  });
  // Six pointed peaks standing around the upper rim (closed cones, outward wound).
  const parts = [band];
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    const peak = new THREE.ConeGeometry(0.18, 0.44, 5);
    peak.deleteAttribute('uv');
    peak.translate(Math.sin(a) * 0.92, 0.96, -Math.cos(a) * 0.92);
    const p = peak.getAttribute('position');
    const col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const c = p.getY(i) > 1.05 ? goldHi : goldMain;
      col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2];
    }
    peak.setAttribute('color', new THREE.BufferAttribute(col, 3));
    peak.computeVertexNormals();
    parts.push(peak);
  }
  return mergeParts(parts);
}

function colorPrim(geo, hex, shade = 1) {
  geo.deleteAttribute('uv');
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  const p = geo.getAttribute('position');
  const rgb = rgbOf(hex, shade);
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    col[i * 3] = rgb[0];
    col[i * 3 + 1] = rgb[1];
    col[i * 3 + 2] = rgb[2];
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/**
 * Faceted Frost Crown in hats.js unit skull frame (rim radius ~1.0 at y = 0, front -z, up +y).
 * Closed glacial circlet + 5 crystalline ice spires + frost-gem brow crest. 1 draw group, <= 350 tris.
 */
function buildFrostCrown() {
  const iceMain = 0x7ec8e3;
  const iceHi = 0xdff7ff;
  const iceDeep = 0x2f6fa3;
  const silver = 0xdbe6f2;
  const parts = [];

  // Closed faceted circlet band (torus scaled to sit cleanly around the brow without hair press)
  const band = new THREE.TorusGeometry(1.03, 0.13, 6, 18);
  band.rotateX(Math.PI / 2);
  band.scale(1.0, 1.35, 1.0);
  band.translate(0, 0.14, 0);
  parts.push(colorPrim(band, silver, 0.96));

  // Inner frost trim ring
  const trim = new THREE.TorusGeometry(0.99, 0.08, 5, 16);
  trim.rotateX(Math.PI / 2);
  trim.translate(0, 0.30, 0);
  parts.push(colorPrim(trim, iceDeep, 1.0));

  // 5 crystalline ice spires arrayed across the front & sides (tallest at center brow -z)
  const spireSpecs = [
    { ang: 0, h: 0.96, r: 0.24, hex: iceHi, tilt: -0.14 },
    { ang: 0.62, h: 0.72, r: 0.20, hex: iceMain, tilt: -0.12 },
    { ang: -0.62, h: 0.72, r: 0.20, hex: iceMain, tilt: -0.12 },
    { ang: 1.32, h: 0.56, r: 0.18, hex: iceMain, tilt: -0.10 },
    { ang: -1.32, h: 0.56, r: 0.18, hex: iceMain, tilt: -0.10 },
  ];
  for (const sp of spireSpecs) {
    const cone = new THREE.ConeGeometry(sp.r, sp.h, 5);
    cone.translate(0, sp.h * 0.5, 0);
    cone.rotateX(sp.tilt);
    cone.rotateY(sp.ang);
    cone.translate(Math.sin(sp.ang) * 1.00, 0.24, -Math.cos(sp.ang) * 1.00);
    parts.push(colorPrim(cone, sp.hex, 1.0));
  }

  // Faceted glacier gem at front brow
  const gem = new THREE.OctahedronGeometry(0.18, 0);
  gem.scale(0.85, 1.25, 0.72);
  gem.translate(0, 0.34, -1.14);
  parts.push(colorPrim(gem, iceHi, 1.0));

  return mergeParts(parts);
}

/**
 * Quad Propeller Cap (Claw Machine keepsake hat): colorful 6-panel Nevada navy/silver/gold dome
 * topped with a brass hub and crossed red-and-gold propeller blades.
 */
function buildClawPropeller() {
  const mainHex = accessoryColor('claw-propeller');
  const panels = [rgbOf(mainHex, 1.0), rgbOf(0xf2cf88, 1.0), rgbOf(0xc9ced6, 1.0)];
  const under = rgbOf(mainHex, 0.68);
  const red = rgbOf(0xd6453a);
  const gold = rgbOf(0xf2cf88);
  const COLS = 18;
  const crownR = (y) => 1.045 * Math.pow(Math.max(0.001, 1 - Math.pow(Math.min(0.999, y / 1.08), 2.5)), 1 / 2.5);
  const dome = buildLathe([
    [0.001, 0.14, under],
    [0.95, 0.14, under],
    [0.98, -0.04, under],
    [1.06, -0.04, panels[0]],
    [1.06, 0.10, gold],
    [crownR(0.32), 0.32, panels[0]],
    [crownR(0.64), 0.64, panels[0]],
    [crownR(0.92), 0.92, panels[0]],
  ], COLS, {
    colorFn: (j, i, _a, _y, c0) => {
      if (j < 5) return c0;
      const seg = Math.floor((i % COLS) / (COLS / 6)) % 3;
      return panels[seg];
    },
    capTop: { y: 1.07, col: gold },
  });
  const stem = new THREE.CylinderGeometry(0.07, 0.08, 0.20, 8);
  stem.deleteAttribute('uv');
  stem.translate(0, 1.15, 0);
  const sp = stem.getAttribute('position');
  const scol = new Float32Array(sp.count * 3);
  for (let i = 0; i < sp.count; i++) { scol[i * 3] = gold[0]; scol[i * 3 + 1] = gold[1]; scol[i * 3 + 2] = gold[2]; }
  stem.setAttribute('color', new THREE.BufferAttribute(scol, 3));
  stem.computeVertexNormals();
  const bladeA = solidBox(0.96, 0.045, 0.16, 0, 1.24, 0, red, 0.35, 0.06);
  const bladeB = solidBox(0.16, 0.045, 0.96, 0, 1.24, 0, gold, 0.35, -0.06);
  return mergeParts([dome, stem, bladeA, bladeB]);
}

/**
 * Reno Artist Beret (Claw Machine keepsake hat): soft tilted cranberry velvet beret with snug
 * ribbed headband and a classic tiny top stem.
 */
function buildClawBeret() {
  const mainHex = accessoryColor('claw-beret');
  const main = rgbOf(mainHex, 1.0);
  const hi = rgbOf(mainHex, 1.16);
  const bandCol = rgbOf(mainHex, 0.65);
  const under = rgbOf(mainHex, 0.55);
  const COLS = 18;
  const beret = buildLathe([
    [0.001, 0.16, under],
    [0.95, 0.16, under],
    [0.98, -0.02, under],
    [1.06, -0.02, bandCol],
    [1.06, 0.16, bandCol],
    [1.26, 0.42, main],
    [1.22, 0.68, main],
    [0.86, 0.88, hi],
    [0.36, 0.96, hi],
  ], COLS, {
    radiusFn: (r, _y, a, j) => {
      if (j < 5) return r;
      // Gentle artistic tilt to the right-back (+x, +z)
      return r * (1 + 0.09 * Math.sin(a - 0.6));
    },
    capTop: { y: 0.98, col: hi },
  });
  const stem = new THREE.CylinderGeometry(0.032, 0.048, 0.18, 6);
  stem.deleteAttribute('uv');
  stem.rotateZ(-0.22);
  stem.translate(0.06, 1.04, 0.04);
  const sp = stem.getAttribute('position');
  const scol = new Float32Array(sp.count * 3);
  for (let i = 0; i < sp.count; i++) { scol[i * 3] = bandCol[0]; scol[i * 3 + 1] = bandCol[1]; scol[i * 3 + 2] = bandCol[2]; }
  stem.setAttribute('color', new THREE.BufferAttribute(scol, 3));
  stem.computeVertexNormals();
  return mergeParts([beret, stem]);
}

/**
 * Chunky Golem Scarf in standing metres centered at the neck base (0, 0, 0; front -z, up +y).
 * Compact rear collar clears backpacks on spine2; two frost-striped knit tails drape over the chest.
 * Closed, outward-wound, 1 draw group, <= 500 tris.
 */
function buildGolemScarf() {
  const cobalt = 0x3b76a8;
  const cobaltDark = 0x244d75;
  const frost = 0x9de6ff;
  const snow = 0xf0f7fc;
  const parts = [];

  // Ribbed knitted collar ring (compact in +z back so it stays clear of backpacks)
  const ring = new THREE.TorusGeometry(0.102, 0.036, 6, 14);
  ring.rotateX(Math.PI / 2);
  const rp = ring.getAttribute('position');
  const rc = new Float32Array(rp.count * 3);
  const cMain = rgbOf(cobalt), cDark = rgbOf(cobaltDark), cFrost = rgbOf(frost), cSnow = rgbOf(snow);
  for (let i = 0; i < rp.count; i++) {
    let x = rp.getX(i), y = rp.getY(i), z = rp.getZ(i);
    const a = Math.atan2(z, x);
    const rib = 1 + 0.04 * Math.cos(a * 14);
    x *= 1.06 * rib;
    // Slightly tighter in the back (+z) to clear spine2 backpacks, cozy forward tuck in front (-z)
    z = z > 0 ? z * 0.90 : z * 1.06 * rib;
    y = y * 1.12 - (z < 0 ? 0.010 * Math.min(1, -z / 0.14) : 0);
    rp.setXYZ(i, x, y + 0.008, z - 0.004);
    const col = Math.abs(y) > 0.028 ? cSnow : (Math.cos(a * 6) > 0.55 ? cFrost : (Math.cos(a * 14) > 0 ? cMain : cDark));
    rc[i * 3] = col[0]; rc[i * 3 + 1] = col[1]; rc[i * 3 + 2] = col[2];
  }
  ring.deleteAttribute('uv');
  ring.setAttribute('color', new THREE.BufferAttribute(rc, 3));
  ring.computeVertexNormals();
  parts.push(ring);

  // Soft front-right knot
  const knot = new THREE.IcosahedronGeometry(0.044, 0);
  knot.scale(1.18, 0.92, 0.78);
  knot.translate(0.044, -0.022, -0.140);
  parts.push(colorPrim(knot, cobaltDark, 1.0));

  // Two layered knitted front tails with glacial-cyan & snow stripes + fringe tassels
  const addTail = (x0, x1, yTop, yBot, zTop, zBot, width, thick, tiltZ) => {
    const segs = 4;
    const len = yTop - yBot;
    for (let i = 0; i < segs; i++) {
      const tm = (i + 0.5) / segs;
      const h = len / segs + 0.004;
      const b = new THREE.BoxGeometry(width * (0.94 + 0.12 * tm), h, thick);
      const px = x0 + (x1 - x0) * tm;
      const py = yTop - len * tm;
      const pz = zTop + (zBot - zTop) * tm - Math.sin(tm * Math.PI) * 0.016;
      b.rotateX(Math.atan2(zBot - zTop, len) * 0.65);
      b.rotateZ(tiltZ);
      b.translate(px, py, pz);
      const hex = i === 2 ? frost : i === 3 ? snow : (i % 2 === 0 ? cobalt : cobaltDark);
      parts.push(colorPrim(b, hex, 1.0));
    }
    for (const fx of [-0.30, 0, 0.30]) {
      const f = new THREE.BoxGeometry(0.011, 0.034, 0.010);
      f.rotateZ(tiltZ);
      f.translate(x1 + fx * width, yBot - 0.015, zBot - 0.002);
      parts.push(colorPrim(f, snow, 1.0));
    }
  };
  addTail(0.050, 0.064, -0.042, -0.260, -0.154, -0.184, 0.070, 0.020, 0.06);
  addTail(0.014, -0.012, -0.048, -0.205, -0.156, -0.182, 0.062, 0.018, -0.09);

  return mergeParts(parts);
}

const BUILDERS = {
  'santa-hat': buildSantaHat,
  'snow-beanie': buildSnowBeanie,
  antlers: buildAntlers,
  'elf-shoes': buildElfShoeToe,
  'unr-cap': buildUnrCap,
  'claw-crown': buildClawCrown,
  'claw-propeller': buildClawPropeller,
  'claw-beret': buildClawBeret,
  'frost-crown': buildFrostCrown,
  'golem-scarf': buildGolemScarf,
};

const geoCache = new Map();
let sharedMaterial = null;

/** Shared, cached BufferGeometry for a mesh-bearing accessory id ('santa-hat' | 'snow-beanie' | 'antlers' | 'elf-shoes'), or null. */
export function getAccessoryGeometry(accId) {
  if (!Object.hasOwn(BUILDERS, accId)) return null;
  let g = geoCache.get(accId);
  if (!g) {
    g = BUILDERS[accId]();
    geoCache.set(accId, g);
  }
  return g;
}

/** Single shared vertex-coloured MeshStandardMaterial used by every wardrobe accessory mesh across all players. */
export function getAccessoryMaterial() {
  if (!sharedMaterial) {
    sharedMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.86,
      metalness: 0.04,
      side: THREE.FrontSide,
    });
  }
  return sharedMaterial;
}

/** Exact triangle count of a BufferGeometry. */
export function geometryTriangles(geo) {
  if (!geo) return 0;
  if (geo.index) return Math.floor(geo.index.count / 3);
  const p = geo.getAttribute('position');
  return p ? Math.floor(p.count / 3) : 0;
}

/** Exact draw-call group count of a BufferGeometry (1 when ungrouped or single-group). */
export function geometryDrawGroups(geo) {
  if (!geo) return 0;
  return geo.groups && geo.groups.length > 0 ? geo.groups.length : 1;
}
