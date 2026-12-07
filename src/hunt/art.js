// Instanced 3D art for campus hunt collectibles, ground glows / night beacons, and pickup sparkles (owner: Neon H).
// Contract: docs/HUNT.md ("art" seam)
//   createFindArt(ctx) -> { set(list), remove(k), pickFx(x, y, z, kind), update(dt, camera, nightFactor), dispose(), drawCalls }
//   - list items: { k, kind, x, y, z } where kind is one of the 8 KINDS ids or 'set:<setId>' (also accepts { kind: 'set', set }).
//   - Instanced, <= 5 draw calls even when all 8 kinds + all 5 set keepsakes + glows/beacons + sparkle bursts are visible (<= 10 budget).
//   - Zero shadow-casting lights; gentle bob & turn; soft ground glow + slender vertical beacon that reads at night.

import * as THREE from 'three';

// Capacities (generous for any 40 m radius plus dense showcase/stress tests; ~50 KB total GPU buffers)
const MAX_COMMON = 160;
const MAX_RARE = 64;
const MAX_SET = 64;
const MAX_BEACONS = MAX_COMMON + MAX_RARE + MAX_SET;

const MAX_BURSTS = 12;
const PARTICLES_PER_BURST = 28;
const MAX_SPARKLES = MAX_BURSTS * PARTICLES_PER_BURST;

// Kind routing: bucket ('common' | 'rare' | 'set'), shape slot index, glow color, hover height, beacon height
const COMMON_KINDS = {
  leaf:   { slot: 0, glow: 0xffb852, hoverY: 0.44, beaconH: 1.38, discR: 0.88, spin: 0.72 },
  pebble: { slot: 1, glow: 0x76d6e8, hoverY: 0.40, beaconH: 1.32, discR: 0.86, spin: 0.62 },
  cone:   { slot: 2, glow: 0x9ad97c, hoverY: 0.43, beaconH: 1.35, discR: 0.86, spin: 0.66 },
  crane:  { slot: 3, glow: 0xffe4cc, hoverY: 0.48, beaconH: 1.42, discR: 0.90, spin: 0.78 },
};

const RARE_KINDS = {
  feather:  { slot: 0, glow: 0xc4e2ff, hoverY: 0.54, beaconH: 1.92, discR: 1.06, spin: 0.84 },
  lens:     { slot: 1, glow: 0x6cd8ff, hoverY: 0.52, beaconH: 1.95, discR: 1.06, spin: 0.76 },
  compass:  { slot: 2, glow: 0xffd05c, hoverY: 0.50, beaconH: 1.90, discR: 1.04, spin: 0.78 },
  postcard: { slot: 3, glow: 0xffb470, hoverY: 0.52, beaconH: 1.88, discR: 1.04, spin: 0.70 },
};

// Signature tints for the 5 campus sets (core keepsake enamel/crystal + tassel + ground glow & night beacon)
export const SET_TINTS = {
  quad:   { tint: 0x8262eb, glow: 0xaa8eff }, // Quad Keepsakes -> Twilight violet-indigo
  lake:   { tint: 0x2eaed1, glow: 0x68deff }, // Lakeside -> Manzanita cerulean-aqua
  hill:   { tint: 0x4fb37c, glow: 0x84ebae }, // North Hill -> High-desert sage-emerald
  arts:   { tint: 0xe65c7e, glow: 0xff8ea8 }, // Arts Row -> Desert Bloom coral-rose
  fields: { tint: 0xf2b938, glow: 0xffe074 }, // Fields and Stands -> Championship sun-gold
};
const DEFAULT_SET_TINT = { tint: 0x62b8e8, glow: 0x9cdfff };

const _c = new THREE.Color();
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _nm = new THREE.Matrix3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

function normalizeKind(rawKind, rawSet) {
  if (typeof rawKind === 'string' && rawKind.startsWith('set:')) {
    return { bucket: 'set', kind: rawKind, setId: rawKind.slice(4) };
  }
  if (rawKind === 'set') {
    const sid = typeof rawSet === 'string' && rawSet ? rawSet : 'quad';
    return { bucket: 'set', kind: `set:${sid}`, setId: sid };
  }
  if (rawKind in COMMON_KINDS) return { bucket: 'common', kind: rawKind, setId: null };
  if (rawKind in RARE_KINDS) return { bucket: 'rare', kind: rawKind, setId: null };
  return { bucket: 'common', kind: 'pebble', setId: null };
}

function infoForKind(rawKind, rawSet) {
  const norm = normalizeKind(rawKind, rawSet);
  if (norm.bucket === 'common') {
    const d = COMMON_KINDS[norm.kind];
    return { bucket: 'common', slot: d.slot, tint: 0xffffff, glow: d.glow, hoverY: d.hoverY, beaconH: d.beaconH, discR: d.discR, spin: d.spin, tier: 0.0 };
  }
  if (norm.bucket === 'rare') {
    const d = RARE_KINDS[norm.kind];
    return { bucket: 'rare', slot: d.slot, tint: 0xffffff, glow: d.glow, hoverY: d.hoverY, beaconH: d.beaconH, discR: d.discR, spin: d.spin, tier: 0.55 };
  }
  const st = SET_TINTS[norm.setId] || DEFAULT_SET_TINT;
  return { bucket: 'set', slot: 0, tint: st.tint, glow: st.glow, hoverY: 0.52, beaconH: 2.02, discR: 1.08, spin: 0.78, tier: 0.65 };
}

// ============================================================================
// Low-poly static geometry builder with per-vertex PBR, emissive, shape slot & tint mask
// ============================================================================
class FindGeoBuilder {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.colors = [];
    this.pbr = [];    // [roughness, metalness, emissive]
    this.slot = [];   // [shapeId, tintMask]
    this.indices = [];
    this.vertexCount = 0;
  }

  add(srcGeo, opts, matrix = null, disposeSource = true) {
    const {
      shapeId = 0,
      hex = 0xffffff,
      roughness = 0.76,
      metalness = 0.04,
      emissive = 0.0,
      tintMask = 0.0,
      flat = false,
      colorFn = null,
    } = opts;

    const geo = flat && srcGeo.index ? srcGeo.toNonIndexed() : srcGeo;
    if (flat || !geo.getAttribute('normal')) geo.computeVertexNormals();

    const posAttr = geo.getAttribute('position');
    const normAttr = geo.getAttribute('normal');
    if (!posAttr) {
      if (geo !== srcGeo) geo.dispose();
      if (disposeSource) srcGeo.dispose();
      return this;
    }

    const baseVertex = this.vertexCount;
    if (matrix) _nm.getNormalMatrix(matrix);
    _c.setHex(hex);

    for (let i = 0; i < posAttr.count; i++) {
      _v.fromBufferAttribute(posAttr, i);
      _n.fromBufferAttribute(normAttr, i);
      if (colorFn) {
        _c.setHex(colorFn(_v.x, _v.y, _v.z, _n.x, _n.y, _n.z));
      }
      if (matrix) {
        _v.applyMatrix4(matrix);
        _n.applyMatrix3(_nm).normalize();
      }
      this.positions.push(_v.x, _v.y, _v.z);
      this.normals.push(_n.x, _n.y, _n.z);
      this.colors.push(_c.r, _c.g, _c.b);
      this.pbr.push(roughness, metalness, emissive);
      this.slot.push(shapeId, tintMask);
    }

    const idx = geo.getIndex();
    if (idx) {
      for (let i = 0; i < idx.count; i++) this.indices.push(baseVertex + idx.getX(i));
    } else {
      for (let i = 0; i < posAttr.count; i++) this.indices.push(baseVertex + i);
    }

    this.vertexCount += posAttr.count;
    if (geo !== srcGeo) geo.dispose();
    if (disposeSource) srcGeo.dispose();
    return this;
  }

  addTransformed(geo, opts, pos = [0, 0, 0], rot = null, scale = null) {
    _p.set(pos[0], pos[1], pos[2]);
    if (rot) {
      _e.set(rot[0], rot[1], rot[2], 'XYZ');
      _q.setFromEuler(_e);
    } else {
      _q.identity();
    }
    if (scale) _s.set(scale[0], scale[1], scale[2]);
    else _s.set(1, 1, 1);
    _m.compose(_p, _q, _s);
    return this.add(geo, opts, _m, true);
  }

  addBox(w, h, d, opts, pos = [0, 0, 0], rot = null, scale = null) {
    return this.addTransformed(new THREE.BoxGeometry(w, h, d), opts, pos, rot, scale);
  }

  addCylinder(rTop, rBot, h, segs, opts, pos = [0, 0, 0], rot = null, scale = null) {
    return this.addTransformed(new THREE.CylinderGeometry(rTop, rBot, h, segs, 1), opts, pos, rot, scale);
  }

  addSphere(r, segW, segH, opts, pos = [0, 0, 0], rot = null, scale = null) {
    return this.addTransformed(new THREE.SphereGeometry(r, segW, segH), opts, pos, rot, scale);
  }

  addCone(r, h, segs, opts, pos = [0, 0, 0], rot = null, scale = null) {
    return this.addTransformed(new THREE.ConeGeometry(r, h, segs, 1), opts, pos, rot, scale);
  }

  addTorus(r, tube, rSegs, tSegs, opts, pos = [0, 0, 0], rot = null, scale = null) {
    return this.addTransformed(new THREE.TorusGeometry(r, tube, rSegs, tSegs), opts, pos, rot, scale);
  }

  addTube(a, b, rTop, rBot, segs, opts) {
    _dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = _dir.length();
    if (len < 1e-5) return this;
    const geo = new THREE.CylinderGeometry(rTop, rBot, len, segs, 1);
    _p.set((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5);
    _dir.divideScalar(len);
    if (_dir.y < -0.9999) _q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
    else _q.setFromUnitVectors(_up, _dir);
    _s.set(1, 1, 1);
    _m.compose(_p, _q, _s);
    return this.add(geo, opts, _m, true);
  }

  build() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.positions), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.normals), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.colors), 3));
    geo.setAttribute('aPbr', new THREE.BufferAttribute(new Float32Array(this.pbr), 3));
    geo.setAttribute('aSlot', new THREE.BufferAttribute(new Float32Array(this.slot), 2));
    const IndexArr = this.vertexCount > 65535 ? Uint32Array : Uint16Array;
    geo.setIndex(new THREE.BufferAttribute(new IndexArr(this.indices), 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 0.6);
    return geo;
  }
}

// Helper: compose a parent tilt matrix for sculpting tilted collectibles cleanly
function makeEulerMatrix(rx, ry, rz) {
  return new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));
}

function addChildToBuilder(b, subBuilder, parentMatrix) {
  const base = b.vertexCount;
  _nm.getNormalMatrix(parentMatrix);
  for (let i = 0; i < subBuilder.vertexCount; i++) {
    const i3 = i * 3;
    const i2 = i * 2;
    _v.set(subBuilder.positions[i3], subBuilder.positions[i3 + 1], subBuilder.positions[i3 + 2]).applyMatrix4(parentMatrix);
    _n.set(subBuilder.normals[i3], subBuilder.normals[i3 + 1], subBuilder.normals[i3 + 2]).applyMatrix3(_nm).normalize();
    b.positions.push(_v.x, _v.y, _v.z);
    b.normals.push(_n.x, _n.y, _n.z);
    b.colors.push(subBuilder.colors[i3], subBuilder.colors[i3 + 1], subBuilder.colors[i3 + 2]);
    b.pbr.push(subBuilder.pbr[i3], subBuilder.pbr[i3 + 1], subBuilder.pbr[i3 + 2]);
    b.slot.push(subBuilder.slot[i2], subBuilder.slot[i2 + 1]);
  }
  for (let i = 0; i < subBuilder.indices.length; i++) {
    b.indices.push(base + subBuilder.indices[i]);
  }
  b.vertexCount += subBuilder.vertexCount;
}

// ============================================================================
// COMMON SILHOUETTES (slot 0: leaf, 1: pebble, 2: cone, 3: crane)
// ============================================================================

function buildLeaf(outB, shapeId) {
  const b = new FindGeoBuilder();

  // 5-lobed stylized Nevada autumn maple/oak leaf shape
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.14);
  shape.lineTo(0.055, -0.125);
  shape.lineTo(0.145, -0.095); // lower right lobe tip
  shape.lineTo(0.115, -0.035);
  shape.lineTo(0.195, 0.040);  // mid right lobe tip
  shape.lineTo(0.105, 0.075);
  shape.lineTo(0.095, 0.145);
  shape.lineTo(0.042, 0.130);
  shape.lineTo(0, 0.225);      // central crown tip
  shape.lineTo(-0.042, 0.130);
  shape.lineTo(-0.095, 0.145);
  shape.lineTo(-0.105, 0.075);
  shape.lineTo(-0.195, 0.040); // mid left lobe tip
  shape.lineTo(-0.115, -0.035);
  shape.lineTo(-0.145, -0.095);// lower left lobe tip
  shape.lineTo(-0.055, -0.125);
  shape.closePath();

  const leafGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.016,
    bevelEnabled: true,
    bevelThickness: 0.007,
    bevelSize: 0.007,
    bevelSegments: 1,
    curveSegments: 1,
  });
  leafGeo.translate(0, 0, -0.008);

  // Subtle organic curl along the blade so light glides across the leaf
  const pos = leafGeo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const arch = x * x * 1.15 - y * y * 0.45 + Math.abs(x) * 0.08;
    pos.setZ(i, z + arch);
  }
  leafGeo.computeVertexNormals();

  // Warm autumn gradient: deep crimson-rust base -> vibrant amber body -> sunlit gold tips
  const cBase = new THREE.Color(0xc43c22);
  const cMid = new THREE.Color(0xe87b26);
  const cTip = new THREE.Color(0xf6be42);
  const cTmp = new THREE.Color();

  b.add(leafGeo, {
    shapeId,
    roughness: 0.68,
    metalness: 0.02,
    emissive: 0.08,
    flat: true,
    colorFn: (x, y) => {
      const t = Math.max(0, Math.min(1, (y + 0.14) / 0.365 + Math.abs(x) * 0.45));
      if (t < 0.52) cTmp.copy(cBase).lerp(cMid, t / 0.52);
      else cTmp.copy(cMid).lerp(cTip, (t - 0.52) / 0.48);
      return cTmp.getHex();
    },
  });

  // Curved dark-chestnut stem petiole
  const stemOpts = { shapeId, hex: 0x5c341d, roughness: 0.84, metalness: 0.02 };
  b.addTube([0, -0.12, 0.002], [0.015, -0.235, -0.024], 0.011, 0.016, 6, stemOpts);

  // Crisp raised golden central midrib & side veins on BOTH faces of the arched leaf!
  const veinOpts = { shapeId, hex: 0xfae088, roughness: 0.54, metalness: 0.04, emissive: 0.10 };
  for (const side of [-1, 1]) {
    const zo = side * 0.016;
    b.addTube([0, -0.11, zo], [0, 0.17, zo - 0.012], 0.0045, 0.0085, 5, veinOpts);
    b.addTube([0, -0.035, zo], [0.135, 0.030, zo + 0.030], 0.0038, 0.0068, 5, veinOpts);
    b.addTube([0, -0.035, zo], [-0.135, 0.030, zo + 0.030], 0.0038, 0.0068, 5, veinOpts);
    b.addTube([0, -0.085, zo], [0.105, -0.075, zo + 0.018], 0.0032, 0.0058, 5, veinOpts);
    b.addTube([0, -0.085, zo], [-0.105, -0.075, zo + 0.018], 0.0032, 0.0058, 5, veinOpts);
  }

  addChildToBuilder(outB, b, makeEulerMatrix(-0.44, 0.0, 0.16));
}

function buildPebble(outB, shapeId) {
  const b = new FindGeoBuilder();

  // Smooth river-tumbled oblate skipping stone with subtle natural asymmetry
  const stoneGeo = new THREE.SphereGeometry(0.185, 16, 12);
  const pos = stoneGeo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    // Flatten vertically & elongate along X like a skipping stone from Manzanita Lake
    x *= 1.16 + 0.06 * Math.sin(z * 11.0);
    y *= 0.48 + 0.04 * Math.cos(x * 9.0);
    z *= 0.90 + 0.06 * Math.cos(x * 8.0 + 0.6);
    pos.setXYZ(i, x, y, z);
  }
  stoneGeo.computeVertexNormals();

  const cDeep = new THREE.Color(0x4c6578);
  const cMid = new THREE.Color(0x7692a8);
  const cTop = new THREE.Color(0xa2bcd0);
  const cQuartz = new THREE.Color(0xf7f1e3);
  const cTmp = new THREE.Color();

  // River-slate sheen with a crisp continuous oblique creamy-white quartz mineral vein!
  b.add(stoneGeo, {
    shapeId,
    roughness: 0.30,
    metalness: 0.06,
    emissive: 0.05,
    colorFn: (x, y, z) => {
      const veinDist = Math.abs(x * 0.52 - z * 0.85 - 0.012);
      const vein2Dist = Math.abs(x * 0.80 + z * 0.60 + 0.072);
      if (veinDist < 0.028) return cQuartz.getHex();
      if (vein2Dist < 0.016) return 0xebe5d5;
      const h = Math.max(0, Math.min(1, (y + 0.088) / 0.176));
      if (h < 0.5) cTmp.copy(cDeep).lerp(cMid, h * 2);
      else cTmp.copy(cMid).lerp(cTop, (h - 0.5) * 2);
      return cTmp.getHex();
    },
  });

  // Proud contoured quartz mineral band hugging cleanly around the exterior of the skipping stone
  const bandPts = [];
  for (let i = 0; i <= 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    // Lies in oblique plane x*0.52 - z*0.85 = 0.012 on the ellipsoid surface (rx~0.218, ry~0.092, rz~0.168)
    const tx = 0.85 * ca * 0.185 + 0.010;
    const tz = 0.52 * ca * 0.185 - 0.012;
    const ty = sa * 0.094;
    bandPts.push([tx, ty, tz]);
  }
  const bandOpts = { shapeId, hex: 0xfaf5e8, roughness: 0.24, metalness: 0.04, emissive: 0.12 };
  for (let i = 0; i < bandPts.length - 1; i++) {
    b.addTube(bandPts[i], bandPts[i + 1], 0.0085, 0.0085, 5, bandOpts);
  }

  // Charming smaller turquoise-aqua lakeside companion pebble stacked gently on the upper shoulder
  b.addSphere(0.068, 10, 8, {
    shapeId,
    hex: 0x4cc2cf,
    roughness: 0.20,
    metalness: 0.08,
    emissive: 0.20,
  }, [0.105, 0.068, 0.032], [0.10, -0.35, -0.26], [1.18, 0.56, 0.94]);

  addChildToBuilder(outB, b, makeEulerMatrix(0.42, 0.25, -0.14));
}

function buildCone(outB, shapeId) {
  const b = new FindGeoBuilder();

  // Inner warm woody axis core
  b.addSphere(0.096, 9, 7, {
    shapeId,
    hex: 0x462817,
    roughness: 0.88,
    metalness: 0.02,
    flat: true,
  }, [0, -0.01, 0], null, [0.98, 1.48, 0.98]);

  // 5 staggered whorls of broad, flattened overlapping woody pine cone bracts (natural Sierra Jeffrey pine cone!)
  const whorls = [
    { y: -0.118, r: 0.072, n: 6, tilt: 0.92, sw: 0.076, sh: 0.056, off: 0.0 },
    { y: -0.060, r: 0.098, n: 7, tilt: 0.76, sw: 0.086, sh: 0.062, off: 0.45 },
    { y: 0.004,  r: 0.102, n: 7, tilt: 0.66, sw: 0.086, sh: 0.062, off: 0.90 },
    { y: 0.068,  r: 0.086, n: 6, tilt: 0.56, sw: 0.076, sh: 0.056, off: 0.25 },
    { y: 0.122,  r: 0.058, n: 5, tilt: 0.44, sw: 0.062, sh: 0.048, off: 0.72 },
  ];

  const scaleCBase = new THREE.Color(0x5c341d);
  const scaleCTip = new THREE.Color(0xc98e54);
  const scaleTmp = new THREE.Color();

  for (let wIdx = 0; wIdx < whorls.length; wIdx++) {
    const w = whorls[wIdx];
    for (let i = 0; i < w.n; i++) {
      const ang = w.off + (i / w.n) * Math.PI * 2;
      const sx = Math.sin(ang) * w.r;
      const sz = Math.cos(ang) * w.r;

      // Broad hexagonal flattened scale plate (reads as woody bract scales, not narrow thorns!)
      const sGeo = new THREE.CylinderGeometry(w.sw * 0.36, w.sw * 0.56, w.sh, 6, 1);
      const qY = new THREE.Quaternion().setFromAxisAngle(_up, ang);
      const qTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), w.tilt);
      qY.multiply(qTilt);
      _m.compose(_p.set(sx, w.y, sz), qY, _s.set(1.18, 1.0, 0.32));

      b.add(sGeo, {
        shapeId,
        roughness: 0.80,
        metalness: 0.02,
        flat: true,
        colorFn: (_vx, vy) => {
          const t = Math.max(0, Math.min(1, (vy / w.sh) + 0.5));
          scaleTmp.copy(scaleCBase).lerp(scaleCTip, t * 0.92);
          return scaleTmp.getHex();
        },
      }, _m, true);
    }
  }

  // Crown cap scales & woody stem
  b.addCylinder(0.022, 0.046, 0.048, 6, { shapeId, hex: 0x9e6738, roughness: 0.80, flat: true }, [0, 0.162, 0]);
  b.addTube([0, 0.165, 0], [0.015, 0.228, -0.01], 0.011, 0.015, 5, { shapeId, hex: 0x4b2c1a, roughness: 0.88 });

  // Fuller fan of fresh Tahoe conifer pine needles crowning the twig!
  const needleAngles = [
    { pos: [0.04, 0.195, 0.015], rot: [0.32, 0.2, 0.62], hex: 0x367a44, len: 0.165 },
    { pos: [0.03, 0.202, -0.025], rot: [-0.36, 0.6, 0.78], hex: 0x4a9656, len: 0.155 },
    { pos: [-0.025, 0.198, 0.02], rot: [0.46, -0.5, -0.58], hex: 0x2e6b3b, len: 0.145 },
    { pos: [-0.02, 0.205, -0.02], rot: [-0.42, -0.4, -0.74], hex: 0x428a4d, len: 0.140 },
  ];
  for (const nd of needleAngles) {
    b.addCone(0.014, nd.len, 4, { shapeId, hex: nd.hex, roughness: 0.72, flat: true }, nd.pos, nd.rot);
  }

  addChildToBuilder(outB, b, makeEulerMatrix(0.24, 0.0, -0.18));
}

function buildCrane(outB, shapeId) {
  const b = new FindGeoBuilder();
  const paperLight = { shapeId, hex: 0xfbf5e8, roughness: 0.72, metalness: 0.02, emissive: 0.06, flat: true };
  const paperShade = { shapeId, hex: 0xe8dcc8, roughness: 0.76, metalness: 0.02, emissive: 0.04, flat: true };
  const paperAccent = { shapeId, hex: 0xd96852, roughness: 0.72, metalness: 0.02, emissive: 0.06, flat: true };

  // Folded diamond origami body (sleek faceted double-pyramid hull)
  b.addTransformed(
    new THREE.OctahedronGeometry(0.115, 0),
    paperLight,
    [0, -0.01, 0.01],
    [0, 0, 0],
    [0.72, 0.64, 1.38],
  );
  // Subtle warm coral inner-fold chest accent stripe
  b.addTransformed(
    new THREE.OctahedronGeometry(0.088, 0),
    paperAccent,
    [0, -0.032, -0.005],
    [0, 0, 0],
    [0.64, 0.44, 1.15],
  );

  // Continuous seamlessly-sculpted swept origami wings (zero seam gap, crisp folded dihedral!)
  for (const side of [-1, 1]) {
    const wing = new THREE.Shape();
    wing.moveTo(0, -0.072);
    wing.lineTo(0.135 * side, -0.042);
    wing.lineTo(0.270 * side, 0.038);
    wing.lineTo(0.140 * side, 0.076);
    wing.lineTo(0, 0.066);
    wing.closePath();
    const wGeo = new THREE.ExtrudeGeometry(wing, { depth: 0.012, bevelEnabled: false });
    wGeo.rotateX(Math.PI * 0.5);
    // Gentle soaring gull-wing fold crease at mid-span (|x| > 0.135 bends slightly flatter!)
    const wPos = wGeo.getAttribute('position');
    for (let i = 0; i < wPos.count; i++) {
      const wx = wPos.getX(i);
      const ax = Math.abs(wx);
      const lift = ax <= 0.135 ? ax * 0.40 : (0.135 * 0.40 + (ax - 0.135) * 0.14);
      wPos.setY(i, wPos.getY(i) + lift);
    }
    wGeo.computeVertexNormals();
    b.addTransformed(wGeo, paperLight, [side * 0.032, 0.016, 0.0], [0.06, 0, 0]);
  }

  // Graceful angled origami neck rising forward (-z)
  b.addCone(0.034, 0.21, 4, paperLight, [0, 0.072, -0.125], [-0.52, Math.PI * 0.25, 0], [0.68, 1.0, 0.92]);
  // Crisp folded crane head & downward-pointing origami beak!
  b.addCone(0.025, 0.092, 4, paperAccent, [0, 0.148, -0.205], [-1.92, Math.PI * 0.25, 0], [0.66, 1.0, 0.86]);

  // Opposing crisp upward-swept origami tail (+z)
  b.addCone(0.036, 0.22, 4, paperShade, [0, 0.068, 0.145], [0.66, Math.PI * 0.25, 0], [0.62, 1.0, 0.95]);

  addChildToBuilder(outB, b, makeEulerMatrix(0.10, 0.0, 0.06));
}

// ============================================================================
// RARE SILHOUETTES (slot 0: feather, 1: lens, 2: compass, 3: postcard)
// ============================================================================

function buildFeather(outB, shapeId) {
  const b = new FindGeoBuilder();

  // Sleek sculpted silver plume silhouette with two authentic delicate feather edge V-notches!
  const plume = new THREE.Shape();
  plume.moveTo(0.000, -0.135);
  // Left broader sweeping vane edge with crisp lower & upper feather notches
  plume.quadraticCurveTo(-0.072, -0.095, -0.088, -0.030);
  plume.lineTo(-0.044, -0.012); // lower left feather notch
  plume.lineTo(-0.092, 0.008);
  plume.quadraticCurveTo(-0.098, 0.078, -0.072, 0.138);
  plume.lineTo(-0.038, 0.148);  // upper left feather notch
  plume.lineTo(-0.064, 0.168);
  plume.quadraticCurveTo(-0.038, 0.228, 0.010, 0.268); // graceful curved plume tip
  // Right sleek trailing vane edge with one mid feather notch
  plume.quadraticCurveTo(0.064, 0.205, 0.074, 0.125);
  plume.quadraticCurveTo(0.080, 0.062, 0.070, 0.022);
  plume.lineTo(0.036, 0.006);   // mid right feather notch
  plume.lineTo(0.072, -0.012);
  plume.quadraticCurveTo(0.068, -0.088, 0.010, -0.135);
  plume.closePath();

  const plumeGeo = new THREE.ExtrudeGeometry(plume, {
    depth: 0.012,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.005,
    bevelSegments: 1,
    curveSegments: 6,
  });
  plumeGeo.translate(0, 0, -0.006);

  // Subtle S-curve arch & feather-vane cupping along quill for graceful 3D shimmer!
  const pPos = plumeGeo.getAttribute('position');
  for (let i = 0; i < pPos.count; i++) {
    const x = pPos.getX(i);
    const y = pPos.getY(i);
    const z = pPos.getZ(i);
    const archZ = -y * y * 0.55 + Math.abs(x) * 0.22;
    const sweepX = Math.sin((y + 0.14) * 5.2) * 0.018;
    pPos.setXYZ(i, x + sweepX, y, z + archZ);
  }
  plumeGeo.computeVertexNormals();

  // Luminous brushed sterling silver -> pale moonlit ice-blue tip gradient
  const cBase = new THREE.Color(0x9cb1cb);
  const cMid = new THREE.Color(0xdce6f4);
  const cTip = new THREE.Color(0x98ccff);
  const cTmp = new THREE.Color();

  b.add(plumeGeo, {
    shapeId,
    roughness: 0.20,
    metalness: 0.80,
    emissive: 0.18,
    flat: true,
    colorFn: (_vx, vy) => {
      const t = Math.max(0, Math.min(1, (vy + 0.135) / 0.405));
      if (t < 0.62) cTmp.copy(cBase).lerp(cMid, t / 0.62);
      else cTmp.copy(cMid).lerp(cTip, (t - 0.62) / 0.38);
      return cTmp.getHex();
    },
  });

  // Raised gleaming central sterling-silver quill / rachis spine running from bare tip to apex!
  const quillPts = [
    [-0.010, -0.245, -0.020],
    [0.002, -0.135, -0.010],
    [0.014, -0.020, 0.000],
    [0.018, 0.095, -0.005],
    [0.012, 0.235, -0.028],
  ];
  const quillOpts = { shapeId, hex: 0xf4f9ff, roughness: 0.14, metalness: 0.88, emissive: 0.22 };
  for (let i = 0; i < quillPts.length - 1; i++) {
    const r0 = 0.012 - i * 0.0022;
    const r1 = 0.010 - i * 0.0022;
    b.addTube(quillPts[i], quillPts[i + 1], r1, r0, 6, quillOpts);
  }

  addChildToBuilder(outB, b, makeEulerMatrix(0.16, 0.0, -0.34));
}

function buildLens(outB, shapeId) {
  const b = new FindGeoBuilder();
  const brass = { shapeId, hex: 0xdca942, roughness: 0.24, metalness: 0.80, emissive: 0.06 };
  const brassBright = { shapeId, hex: 0xf4cf72, roughness: 0.20, metalness: 0.84, emissive: 0.10 };
  const wood = { shapeId, hex: 0x5c3924, roughness: 0.78, metalness: 0.04 };

  // Ornate circular antique brass lens bezel (centered at y = +0.07)
  const cy = 0.072;
  b.addTorus(0.138, 0.022, 8, 22, brass, [0, cy, 0]);
  b.addTorus(0.156, 0.009, 6, 22, brassBright, [0, cy, 0]);

  // 4 cardinal celestial brass pips around the bezel (N, E, S, W) + small star finial at top
  const pips = [[0, cy + 0.165, 0], [0.165, cy, 0], [-0.165, cy, 0]];
  for (const pp of pips) {
    b.addSphere(0.016, 7, 6, brassBright, pp);
  }
  b.addTransformed(new THREE.OctahedronGeometry(0.024, 0), brassBright, [0, cy + 0.188, 0], [0, 0, 0], [0.9, 1.3, 0.5]);

  // Domed celestial sapphire glass lens (luminous cerulean center -> deep planetarium blue rim)
  const cCenter = new THREE.Color(0x7be0ff);
  const cRim = new THREE.Color(0x286cb8);
  const cTmp = new THREE.Color();
  const glassGeo = new THREE.SphereGeometry(0.132, 16, 10);
  b.addTransformed(glassGeo, {
    shapeId,
    roughness: 0.08,
    metalness: 0.14,
    emissive: 0.44,
    colorFn: (x, y) => {
      const r = Math.min(1, Math.hypot(x, y) / 0.132);
      cTmp.copy(cCenter).lerp(cRim, r * r * 0.92);
      return cTmp.getHex();
    },
  }, [0, cy, 0], null, [1.0, 1.0, 0.26]);

  // Subtle starlight specular glint bars on both sides of the optical lens
  for (const side of [-1, 1]) {
    b.addBox(0.068, 0.016, 0.008, {
      shapeId,
      hex: 0xeaf8ff,
      roughness: 0.06,
      metalness: 0.05,
      emissive: 0.72,
    }, [-0.042 * side, cy + 0.044, side * 0.032], [0, 0, 0.62 * side]);
  }

  // Brass neck ferrule + turned wooden/brass handle extending cleanly below bezel
  b.addCylinder(0.028, 0.020, 0.052, 10, brassBright, [0, cy - 0.162, 0]);
  b.addCylinder(0.020, 0.025, 0.145, 10, wood, [0, cy - 0.250, 0]);
  b.addCylinder(0.027, 0.027, 0.018, 10, brass, [0, cy - 0.205, 0]);
  b.addSphere(0.028, 8, 7, brassBright, [0, cy - 0.328, 0]);

  addChildToBuilder(outB, b, makeEulerMatrix(-0.22, 0.0, -0.26));
}

function buildCompass(outB, shapeId) {
  const b = new FindGeoBuilder();
  const brass = { shapeId, hex: 0xd49f3a, roughness: 0.26, metalness: 0.80, emissive: 0.05 };
  const brassBright = { shapeId, hex: 0xf2c966, roughness: 0.20, metalness: 0.84, emissive: 0.10 };
  const brassDark = { shapeId, hex: 0x7d5a20, roughness: 0.36, metalness: 0.72 };

  // Turned brass pocket compass drum (lying flat in XZ first, then tilted nicely toward viewer!)
  b.addCylinder(0.164, 0.170, 0.056, 20, brass, [0, 0, 0]);
  b.addTorus(0.162, 0.020, 7, 22, brassBright, [0, 0.028, 0], [Math.PI * 0.5, 0, 0]);
  b.addTorus(0.164, 0.014, 6, 20, brassDark, [0, -0.026, 0], [Math.PI * 0.5, 0, 0]);

  // Top watch-crown stem & classic brass suspension ring (at -z = North / 12 o'clock)
  b.addCylinder(0.020, 0.024, 0.044, 8, brassBright, [0, 0.004, -0.184], [Math.PI * 0.5, 0, 0]);
  b.addTorus(0.048, 0.010, 6, 14, brassBright, [0, 0.004, -0.236], [Math.PI * 0.5, 0, 0]);

  // Recessed cream-parchment compass dial face
  b.addCylinder(0.144, 0.144, 0.016, 20, {
    shapeId,
    hex: 0xf7efe0,
    roughness: 0.80,
    metalness: 0.02,
    emissive: 0.12,
  }, [0, 0.024, 0]);

  // Subtle dark-bronze cardinal ticks & inner compass rose ring
  b.addTorus(0.106, 0.005, 5, 20, brassDark, [0, 0.034, 0], [Math.PI * 0.5, 0, 0]);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const isNorth = i === 0;
    b.addBox(isNorth ? 0.024 : 0.016, 0.008, isNorth ? 0.044 : 0.034, {
      shapeId,
      hex: isNorth ? 0xc93628 : 0x453526,
      roughness: 0.65,
      metalness: 0.10,
      emissive: isNorth ? 0.14 : 0.0,
    }, [Math.sin(a) * 0.118, 0.036, -Math.cos(a) * 0.118], [0, -a, 0]);
  }

  // Proud sculpted diamond compass needle (crimson north half + bright silver south half!)
  const needleYaw = 0.42;
  const nMat = makeEulerMatrix(0, needleYaw, 0);
  const needleSub = new FindGeoBuilder();
  needleSub.addCone(0.024, 0.112, 4, {
    shapeId,
    hex: 0xe03228,
    roughness: 0.34,
    metalness: 0.25,
    emissive: 0.18,
    flat: true,
  }, [0, 0.046, -0.056], [-Math.PI * 0.5, 0, Math.PI * 0.25], [1.0, 1.0, 0.32]);
  needleSub.addCone(0.024, 0.112, 4, {
    shapeId,
    hex: 0xe2eaf5,
    roughness: 0.22,
    metalness: 0.78,
    emissive: 0.10,
    flat: true,
  }, [0, 0.046, 0.056], [Math.PI * 0.5, 0, Math.PI * 0.25], [1.0, 1.0, 0.32]);
  addChildToBuilder(b, needleSub, nMat);

  // Gleaming brass center pivot cap
  b.addSphere(0.020, 8, 6, brassBright, [0, 0.050, 0], null, [1.0, 0.65, 1.0]);

  // Tilt compass ~52° upright so the dial face, red needle & brass ring read gloriously!
  addChildToBuilder(outB, b, makeEulerMatrix(0.92, 0.0, 0.12));
}

function buildPostcard(outB, shapeId) {
  const b = new FindGeoBuilder();

  // Flat vintage Nevada postcard cardstock (0.40 m wide x 0.275 m tall) — curved smoothly after assembly!
  b.addTransformed(
    new THREE.BoxGeometry(0.40, 0.275, 0.014, 8, 4, 1),
    { shapeId, hex: 0xf6ecd8, roughness: 0.78, metalness: 0.02, emissive: 0.08 },
    [0, 0, 0],
  );

  // --- FRONT FACE (+z): Miniature high-desert Reno Sierra scenic vista ---
  const zF = 0.010;
  // Crisp cobalt Reno sky upper band
  b.addTransformed(new THREE.BoxGeometry(0.352, 0.095, 0.005, 6, 1, 1), { shapeId, hex: 0x3b7bc2, roughness: 0.75, emissive: 0.08 }, [0, 0.064, zF]);
  // Warm Sierra golden-apricot sunset horizon band
  b.addTransformed(new THREE.BoxGeometry(0.352, 0.058, 0.005, 6, 1, 1), { shapeId, hex: 0xf2a752, roughness: 0.74, emissive: 0.14 }, [0, -0.008, zF]);
  // Radiant golden Sierra sun disc
  b.addSphere(0.028, 10, 8, { shapeId, hex: 0xffea96, roughness: 0.40, emissive: 0.40 }, [0.092, 0.058, zF + 0.004], null, [1.0, 1.0, 0.22]);
  // Twin low-poly Sierra Nevada mountain peaks with crisp snow caps (rising cleanly above the Quad lawn!)
  const mtnOpts = { shapeId, hex: 0x6f5a7d, roughness: 0.80, flat: true };
  const snowOpts = { shapeId, hex: 0xf5f8fc, roughness: 0.72, emissive: 0.12, flat: true };
  b.addCone(0.086, 0.100, 4, mtnOpts, [-0.078, 0.008, zF + 0.006], [0, Math.PI * 0.25, 0], [1.22, 1.0, 0.14]);
  b.addCone(0.034, 0.040, 4, snowOpts, [-0.078, 0.040, zF + 0.008], [0, Math.PI * 0.25, 0], [1.16, 1.0, 0.14]);
  b.addCone(0.070, 0.080, 4, { ...mtnOpts, hex: 0x856d8f }, [0.022, -0.004, zF + 0.005], [0, Math.PI * 0.25, 0], [1.22, 1.0, 0.14]);
  b.addCone(0.026, 0.030, 4, snowOpts, [0.022, 0.022, zF + 0.007], [0, Math.PI * 0.25, 0], [1.18, 1.0, 0.14]);
  // Green campus Quad foreground strip & tiny red-brick hall silhouette neatly offset right!
  b.addTransformed(new THREE.BoxGeometry(0.352, 0.072, 0.006, 6, 1, 1), { shapeId, hex: 0x5c9646, roughness: 0.82 }, [0, -0.074, zF + 0.001]);
  b.addBox(0.080, 0.042, 0.007, { shapeId, hex: 0xb34c38, roughness: 0.80 }, [0.095, -0.064, zF + 0.005]);
  b.addBox(0.086, 0.009, 0.008, { shapeId, hex: 0xf2ead8, roughness: 0.78 }, [0.095, -0.042, zF + 0.006]);

  // --- BACK FACE (-z): Vintage divided postcard address lines & crimson stamp ---
  const zB = -0.010;
  const inkOpts = { shapeId, hex: 0x99876e, roughness: 0.85 };
  b.addBox(0.008, 0.21, 0.004, inkOpts, [0, 0, zB]);
  for (let row = 0; row < 3; row++) {
    b.addTransformed(new THREE.BoxGeometry(0.135, 0.008, 0.004, 4, 1, 1), inkOpts, [0.092, -0.015 - row * 0.034, zB]);
  }
  // Vintage crimson-coral postage stamp in upper-right back corner
  b.addBox(0.062, 0.072, 0.004, { shapeId, hex: 0xffffff, roughness: 0.80 }, [0.136, 0.078, zB]);
  b.addBox(0.050, 0.060, 0.005, { shapeId, hex: 0xd94b3b, roughness: 0.72, emissive: 0.10 }, [0.136, 0.078, zB - 0.002]);

  // Gently bow the entire assembled card & artwork together so zero layers clip!
  for (let i = 0; i < b.vertexCount; i++) {
    const i3 = i * 3;
    const x = b.positions[i3];
    b.positions[i3 + 2] -= x * x * 0.36;
  }

  addChildToBuilder(outB, b, makeEulerMatrix(-0.24, 0.0, 0.10));
}

// ============================================================================
// SET KEEPSAKE SILHOUETTE (one ornate form tinted per set via aInstTint & tintMask)
// ============================================================================

function buildKeepsake(outB) {
  const b = new FindGeoBuilder();
  // Untinted radiant gold metalwork (tintMask = 0.0)
  const gold = { shapeId: 0, hex: 0xe8bc4c, roughness: 0.22, metalness: 0.84, emissive: 0.10, tintMask: 0.0 };
  const goldBright = { shapeId: 0, hex: 0xffe084, roughness: 0.18, metalness: 0.86, emissive: 0.16, tintMask: 0.0 };
  // Per-set tinted crystal gem, enamel inlay & silk tassel (tintMask = 1.0, white base multiplied by aInstTint!)
  const gemCore = { shapeId: 0, hex: 0xffffff, roughness: 0.12, metalness: 0.12, emissive: 0.48, tintMask: 1.0, flat: true };
  const enamelRing = { shapeId: 0, hex: 0xdcdcdc, roughness: 0.34, metalness: 0.12, emissive: 0.18, tintMask: 1.0 };
  const silkTassel = { shapeId: 0, hex: 0xf2f2f2, roughness: 0.78, metalness: 0.02, emissive: 0.08, tintMask: 1.0, flat: true };

  // Ornate gilded octagonal medallion frame
  b.addTorus(0.142, 0.022, 6, 8, gold, [0, 0.02, 0], [0, 0, Math.PI / 8]);
  // Inner set-colored enamel bezel ring
  b.addTorus(0.114, 0.014, 6, 8, enamelRing, [0, 0.02, 0], [0, 0, Math.PI / 8]);

  // Four sculpted compass-star golden filigree prongs at N/E/S/W
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    b.addCone(0.026, 0.068, 4, goldBright, [Math.sin(a) * 0.172, 0.02 + Math.cos(a) * 0.172, 0], [0, 0, -a], [1.0, 1.0, 0.42]);
  }
  // Delicate corner gold beads at diagonals
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    b.addSphere(0.017, 7, 6, goldBright, [Math.sin(a) * 0.155, 0.02 + Math.cos(a) * 0.155, 0]);
  }

  // Faceted central set-colored keepsake star crystal (double octahedral star)
  b.addTransformed(new THREE.OctahedronGeometry(0.096, 0), gemCore, [0, 0.02, 0], [0, 0, 0], [0.95, 1.15, 0.56]);
  b.addTransformed(new THREE.OctahedronGeometry(0.072, 0), gemCore, [0, 0.02, 0], [0, 0, Math.PI * 0.25], [1.05, 1.05, 0.44]);

  // Top gilded bail ring & suspension loop
  b.addTorus(0.036, 0.009, 6, 12, goldBright, [0, 0.228, 0]);

  // Bottom golden bell collar + flowing set-colored silk keepsake tassel!
  b.addCylinder(0.018, 0.026, 0.032, 8, goldBright, [0, -0.168, 0]);
  b.addCone(0.038, 0.098, 7, silkTassel, [0, -0.228, 0]);

  addChildToBuilder(outB, b, makeEulerMatrix(0.08, 0.0, 0.0));
}

// ============================================================================
// SHARED FIND PBR MATERIAL (1 Shader Program for Common + Rare + Set meshes!)
// ============================================================================

function createFindMaterial(nightUniform, timeUniform) {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.72,
    metalness: 0.04,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFindNight = nightUniform;
    shader.uniforms.uFindTime = timeUniform;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec3 aPbr;
attribute vec2 aSlot;
attribute float aInstShape;
attribute vec3 aInstTint;
attribute vec3 aInstGlow;
varying vec3 vFindPbr;
varying vec3 vFindGlow;`,
      )
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
vColor.xyz = mix( vColor.xyz, vColor.xyz * aInstTint, aSlot.y );
vFindPbr = aPbr;
vFindGlow = aInstGlow;`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
if ( abs( aSlot.x - aInstShape ) > 0.25 ) {
  gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
}`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uFindNight;
uniform float uFindTime;
varying vec3 vFindPbr;
varying vec3 vFindGlow;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = clamp( vFindPbr.x, 0.05, 1.0 );`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
metalnessFactor = clamp( vFindPbr.y, 0.0, 1.0 );`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  float _nf = clamp( uFindNight, 0.0, 1.0 );
  vec3 _n = normalize( normal );
  vec3 _v = normalize( vViewPosition );
  float _ndv = clamp( dot( _n, _v ), 0.0, 1.0 );
  float _rim = pow( 1.0 - _ndv, 2.0 );
  float _pulse = 0.88 + 0.12 * sin( uFindTime * 2.6 );

  vec3 _albedo = diffuseColor.rgb;
  float _lum = dot( _albedo, vec3( 0.2126, 0.7152, 0.0722 ) );
  float _nightGain = mix( 1.50, 1.12, smoothstep( 0.02, 0.40, _lum ) );
  diffuseColor.rgb = mix( _albedo, _albedo * _nightGain + vec3( 0.008 ), _nf );

  float _core = vFindPbr.z * mix( 0.26, 0.68, _nf ) * _pulse;
  vec3 _rimCol = mix( vFindGlow, vec3( 1.0, 0.96, 0.86 ), 0.34 );
  vec3 _rimRad = _rimCol * _rim * mix( 0.14, 0.56, _nf ) * _pulse;
  vec3 _nightFill = ( diffuseColor.rgb * 0.68 + vFindGlow * 0.22 ) * ( 0.26 * ( 0.44 + 0.56 * _ndv ) * _nf );

  totalEmissiveRadiance += diffuseColor.rgb * _core + _rimRad + _nightFill;
}`,
      );
  };

  mat.customProgramCacheKey = () => 'unrHuntFindMatV1';
  return mat;
}

// ============================================================================
// GROUND GLOW + THIN NIGHT LIGHT BEACON (1 InstancedMesh, 1 draw call)
// ============================================================================

function buildBeaconGeometry() {
  const positions = [];
  const uvs = [];
  const parts = []; // 0 = ground halo disc, 1 = vertical light thread
  const normals = [];
  const indices = [];
  let vBase = 0;

  // 1. Horizontal ground glow quad at y = 0.032 (radius 0.54 m; scaled per instance)
  const r = 0.54;
  const y0 = 0.032;
  positions.push(-r, y0, -r,  r, y0, -r,  r, y0, r,  -r, y0, r);
  uvs.push(0, 0,  1, 0,  1, 1,  0, 1);
  parts.push(0, 0, 0, 0);
  normals.push(0, 1, 0,  0, 1, 0,  0, 1, 0,  0, 1, 0);
  indices.push(vBase, vBase + 2, vBase + 1,  vBase, vBase + 3, vBase + 2);
  vBase += 4;

  // 2. Three intersecting slender vertical planes (0, 60, 120 deg) tapering upward from y=0.04 to y=1.0
  const wBot = 0.20;
  const wTop = 0.095;
  for (let p = 0; p < 3; p++) {
    const a = (p / 3) * Math.PI;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const nx = -sa;
    const nz = ca;
    positions.push(
      -ca * wBot, 0.04, -sa * wBot,
       ca * wBot, 0.04,  sa * wBot,
       ca * wTop, 1.00,  sa * wTop,
      -ca * wTop, 1.00, -sa * wTop,
    );
    uvs.push(0, 0,  1, 0,  1, 1,  0, 1);
    parts.push(1, 1, 1, 1);
    normals.push(nx, 0, nz,  nx, 0, nz,  nx, 0, nz,  nx, 0, nz);
    indices.push(vBase, vBase + 1, vBase + 2,  vBase, vBase + 2, vBase + 3);
    vBase += 4;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(normals), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  geo.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(parts), 1));
  geo.setIndex(indices);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.6, 0), 1.4);
  return geo;
}

function createBeaconMaterial(nightUniform, timeUniform) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uNight: nightUniform,
      uTime: timeUniform,
    },
    vertexShader: /* glsl */ `
attribute float aPart;
attribute vec3 aBeaconColor;
attribute vec3 aBeaconParams; // x: phase, y: tierBoost, z: heightScale

varying vec2 vUv;
varying float vPart;
varying vec3 vColor;
varying vec3 vParams;
varying float vFacing;

void main() {
  vUv = uv;
  vPart = aPart;
  vColor = aBeaconColor;
  vParams = aBeaconParams;

  vec3 pos = position;
  if ( aPart > 0.5 ) {
    pos.y = 0.04 + ( pos.y - 0.04 ) * aBeaconParams.z;
  }

  vec4 worldPos = modelMatrix * instanceMatrix * vec4( pos, 1.0 );
  vec3 worldN = normalize( mat3( modelMatrix ) * mat3( instanceMatrix ) * normal );
  vec3 viewDir = normalize( cameraPosition - worldPos.xyz );
  vFacing = abs( dot( worldN, viewDir ) );

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}`,
    fragmentShader: /* glsl */ `
uniform float uNight;
uniform float uTime;

varying vec2 vUv;
varying float vPart;
varying vec3 vColor;
varying vec3 vParams;
varying float vFacing;

void main() {
  float nf = clamp( uNight, 0.0, 1.0 );
  float phase = vParams.x;
  float tier = vParams.y;
  float pulse = 0.86 + 0.14 * sin( uTime * 2.4 + phase );

  if ( vPart < 0.5 ) {
    // Soft ground glow pool + delicate breathing perimeter ring
    vec2 p = vUv * 2.0 - 1.0;
    float r = length( p );
    if ( r > 1.0 ) discard;
    float pool = exp( -r * r * 5.2 ) * 0.58;
    float ring = exp( -pow( ( r - 0.67 ) / 0.115, 2.0 ) ) * 0.72;
    float edgeFade = smoothstep( 1.0, 0.84, r );
    float strength = mix( 0.26 + tier * 0.14, 0.64 + tier * 0.24, nf );
    float intensity = ( pool + ring ) * edgeFade * pulse * strength;
    vec3 col = mix( vColor, vec3( 1.0, 0.98, 0.92 ), pool * 0.45 );
    gl_FragColor = vec4( col * intensity, intensity );
  } else {
    // Slender vertical light thread (whispers by day, reads clearly at night without shouting)
    float u = vUv.x * 2.0 - 1.0;
    float h = vUv.y;
    float core = exp( -u * u * 26.0 );
    float halo = exp( -u * u * 5.8 ) * 0.34;
    float hMask = smoothstep( 1.0, 0.70, abs( u ) );
    float vFade = smoothstep( 0.0, 0.08, h ) * pow( max( 0.0, 1.0 - h ), 1.75 );
    float shimmer = 0.82 + 0.18 * sin( h * 11.0 - uTime * 2.8 + phase );
    float angleSoft = 0.34 + 0.66 * smoothstep( 0.05, 0.65, vFacing );
    float strength = mix( 0.11 + tier * 0.11, 0.56 + tier * 0.28, nf );
    float intensity = ( core + halo ) * hMask * vFade * shimmer * angleSoft * pulse * strength;
    vec3 col = mix( vColor, vec3( 1.0, 0.98, 0.94 ), core * 0.50 );
    gl_FragColor = vec4( col * intensity, intensity );
  }
}`,
  });
}

// ============================================================================
// PICKUP SPARKLE BURST (1 InstancedMesh, 1 draw call for all active pickups)
// ============================================================================

function buildSparkleGeometry() {
  // Faceted 3D diamond star crystal so sparkles read cleanly at any screen DPI & camera angle
  const geo = new THREE.OctahedronGeometry(0.065, 0);
  geo.scale(0.56, 1.48, 0.56);
  const nonIdx = geo.toNonIndexed();
  geo.dispose();
  nonIdx.computeVertexNormals();
  return nonIdx;
}

function createSparkleMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    vertexShader: /* glsl */ `
attribute vec3 aSparkleColor;
attribute float aSparkleAlpha;

varying vec3 vColor;
varying float vAlpha;
varying float vFacet;

void main() {
  vColor = aSparkleColor;
  vAlpha = aSparkleAlpha;
  vec3 worldN = normalize( mat3( modelMatrix ) * mat3( instanceMatrix ) * normal );
  vFacet = 0.68 + 0.32 * max( 0.0, worldN.y * 0.7 + 0.3 );
  vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4( position, 1.0 );
  gl_Position = projectionMatrix * mvPosition;
}`,
    fragmentShader: /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
varying float vFacet;

void main() {
  if ( vAlpha <= 0.005 ) discard;
  vec3 col = mix( vColor, vec3( 1.0, 0.99, 0.92 ), 0.34 * vFacet ) * ( 0.92 + 0.32 * vFacet );
  gl_FragColor = vec4( col, clamp( vAlpha, 0.0, 1.0 ) );
}`,
  });
}

// ============================================================================
// PUBLIC FACTORY: createFindArt(ctx)
// ============================================================================

export function createFindArt(ctx) {
  const scene = ctx?.scene || null;
  const group = new THREE.Group();
  group.name = 'HuntFinds';
  if (scene) scene.add(group);

  const nightUniform = { value: 0 };
  const timeUniform = { value: 0 };

  // Build the 3 solid find geometries (Common = 4 shapes, Rare = 4 shapes, Set = 1 keepsake)
  const commonB = new FindGeoBuilder();
  buildLeaf(commonB, 0);
  buildPebble(commonB, 1);
  buildCone(commonB, 2);
  buildCrane(commonB, 3);
  const commonGeo = commonB.build();

  const rareB = new FindGeoBuilder();
  buildFeather(rareB, 0);
  buildLens(rareB, 1);
  buildCompass(rareB, 2);
  buildPostcard(rareB, 3);
  const rareGeo = rareB.build();

  const setB = new FindGeoBuilder();
  buildKeepsake(setB);
  const setGeo = setB.build();

  const findMat = createFindMaterial(nightUniform, timeUniform);

  function makeFindMesh(name, geo, capacity) {
    const shapeArr = new Float32Array(capacity);
    const tintArr = new Float32Array(capacity * 3);
    const glowArr = new Float32Array(capacity * 3);
    const shapeAttr = new THREE.InstancedBufferAttribute(shapeArr, 1);
    const tintAttr = new THREE.InstancedBufferAttribute(tintArr, 3);
    const glowAttr = new THREE.InstancedBufferAttribute(glowArr, 3);
    shapeAttr.setUsage(THREE.DynamicDrawUsage);
    tintAttr.setUsage(THREE.DynamicDrawUsage);
    glowAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aInstShape', shapeAttr);
    geo.setAttribute('aInstTint', tintAttr);
    geo.setAttribute('aInstGlow', glowAttr);

    const mesh = new THREE.InstancedMesh(geo, findMat, capacity);
    mesh.name = name;
    mesh.count = 0;
    mesh.visible = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(mesh);
    return { mesh, geo, capacity, shapeArr, tintArr, glowArr, shapeAttr, tintAttr, glowAttr };
  }

  const commonLayer = makeFindMesh('HuntFindsCommon', commonGeo, MAX_COMMON);
  const rareLayer = makeFindMesh('HuntFindsRare', rareGeo, MAX_RARE);
  const setLayer = makeFindMesh('HuntFindsSet', setGeo, MAX_SET);

  // Build ground glow + thin night beacon layer (1 draw call for all finds)
  const beaconGeo = buildBeaconGeometry();
  const beaconColorArr = new Float32Array(MAX_BEACONS * 3);
  const beaconParamsArr = new Float32Array(MAX_BEACONS * 3);
  const beaconColorAttr = new THREE.InstancedBufferAttribute(beaconColorArr, 3);
  const beaconParamsAttr = new THREE.InstancedBufferAttribute(beaconParamsArr, 3);
  beaconColorAttr.setUsage(THREE.DynamicDrawUsage);
  beaconParamsAttr.setUsage(THREE.DynamicDrawUsage);
  beaconGeo.setAttribute('aBeaconColor', beaconColorAttr);
  beaconGeo.setAttribute('aBeaconParams', beaconParamsAttr);

  const beaconMat = createBeaconMaterial(nightUniform, timeUniform);
  const beaconMesh = new THREE.InstancedMesh(beaconGeo, beaconMat, MAX_BEACONS);
  beaconMesh.name = 'HuntFindsBeacons';
  beaconMesh.count = 0;
  beaconMesh.visible = false;
  beaconMesh.castShadow = false;
  beaconMesh.receiveShadow = false;
  beaconMesh.frustumCulled = false;
  beaconMesh.renderOrder = 2;
  beaconMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(beaconMesh);

  // Build pickup sparkle burst layer (1 draw call for all simultaneous local + remote pickups)
  const sparkleGeo = buildSparkleGeometry();
  const sparkleColorArr = new Float32Array(MAX_SPARKLES * 3);
  const sparkleAlphaArr = new Float32Array(MAX_SPARKLES);
  const sparkleColorAttr = new THREE.InstancedBufferAttribute(sparkleColorArr, 3);
  const sparkleAlphaAttr = new THREE.InstancedBufferAttribute(sparkleAlphaArr, 1);
  sparkleColorAttr.setUsage(THREE.DynamicDrawUsage);
  sparkleAlphaAttr.setUsage(THREE.DynamicDrawUsage);
  sparkleGeo.setAttribute('aSparkleColor', sparkleColorAttr);
  sparkleGeo.setAttribute('aSparkleAlpha', sparkleAlphaAttr);

  const sparkleMat = createSparkleMaterial();
  const sparkleMesh = new THREE.InstancedMesh(sparkleGeo, sparkleMat, MAX_SPARKLES);
  sparkleMesh.name = 'HuntPickupSparkles';
  sparkleMesh.count = 0;
  sparkleMesh.visible = false;
  sparkleMesh.castShadow = false;
  sparkleMesh.receiveShadow = false;
  sparkleMesh.frustumCulled = false;
  sparkleMesh.renderOrder = 3;
  sparkleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(sparkleMesh);

  // Active find entries keyed by k
  const items = new Map();
  let itemsDirty = true;

  // Sparkle burst ring buffer (zero per-frame allocations)
  const bursts = [];
  for (let b = 0; b < MAX_BURSTS; b++) {
    const parts = [];
    for (let i = 0; i < PARTICLES_PER_BURST; i++) {
      parts.push({
        vx: 0, vy: 0, vz: 0,
        ox: 0, oy: 0, oz: 0,
        spinX: 0, spinY: 0, spinZ: 0,
        baseScale: 1,
        life: 0.75,
        mode: 0, // 0 = flash ray, 1 = outward arc spark, 2 = rising chime mote
        r: 1, g: 1, b: 1,
      });
    }
    bursts.push({ active: false, age: 0, maxLife: 1.0, x: 0, y: 0, z: 0, parts });
  }
  let nextBurstSlot = 0;
  let elapsed = 0;
  let disposed = false;

  // Deterministic PRNG for sparkle burst variety without Math.random GC jitter
  let fxSeed = 133791;
  function rand01() {
    fxSeed = (Math.imul(fxSeed, 1664525) + 1013904223) >>> 0;
    return fxSeed / 4294967295;
  }

  function syncStaticAttrs() {
    let ci = 0, ri = 0, si = 0, bi = 0;

    for (const rec of items.values()) {
      const layer = rec.bucket === 'common' ? commonLayer : (rec.bucket === 'rare' ? rareLayer : setLayer);
      const idx = rec.bucket === 'common' ? ci : (rec.bucket === 'rare' ? ri : si);
      if (idx < layer.capacity) {
        layer.shapeArr[idx] = rec.slot;
        const o3 = idx * 3;
        layer.tintArr[o3] = rec.tintR;
        layer.tintArr[o3 + 1] = rec.tintG;
        layer.tintArr[o3 + 2] = rec.tintB;
        layer.glowArr[o3] = rec.glowR;
        layer.glowArr[o3 + 1] = rec.glowG;
        layer.glowArr[o3 + 2] = rec.glowB;
        rec.layerIndex = idx;
        if (rec.bucket === 'common') ci++;
        else if (rec.bucket === 'rare') ri++;
        else si++;
      } else {
        rec.layerIndex = -1;
      }

      if (bi < MAX_BEACONS) {
        const b3 = bi * 3;
        beaconColorArr[b3] = rec.glowR;
        beaconColorArr[b3 + 1] = rec.glowG;
        beaconColorArr[b3 + 2] = rec.glowB;
        beaconParamsArr[b3] = rec.phase;
        beaconParamsArr[b3 + 1] = rec.tier;
        beaconParamsArr[b3 + 2] = rec.beaconH;

        _p.set(rec.x, rec.y, rec.z);
        _q.identity();
        _s.set(rec.discR, 1, rec.discR);
        _m.compose(_p, _q, _s);
        beaconMesh.setMatrixAt(bi, _m);
        bi++;
      }
    }

    commonLayer.mesh.count = ci;
    commonLayer.mesh.visible = ci > 0;
    rareLayer.mesh.count = ri;
    rareLayer.mesh.visible = ri > 0;
    setLayer.mesh.count = si;
    setLayer.mesh.visible = si > 0;

    beaconMesh.count = bi;
    beaconMesh.visible = bi > 0;

    if (ci > 0) {
      commonLayer.shapeAttr.needsUpdate = true;
      commonLayer.tintAttr.needsUpdate = true;
      commonLayer.glowAttr.needsUpdate = true;
    }
    if (ri > 0) {
      rareLayer.shapeAttr.needsUpdate = true;
      rareLayer.tintAttr.needsUpdate = true;
      rareLayer.glowAttr.needsUpdate = true;
    }
    if (si > 0) {
      setLayer.shapeAttr.needsUpdate = true;
      setLayer.tintAttr.needsUpdate = true;
      setLayer.glowAttr.needsUpdate = true;
    }
    if (bi > 0) {
      beaconColorAttr.needsUpdate = true;
      beaconParamsAttr.needsUpdate = true;
      beaconMesh.instanceMatrix.needsUpdate = true;
    }

    itemsDirty = false;
  }

  function syncFindTransforms() {
    let commonTouch = false;
    let rareTouch = false;
    let setTouch = false;

    for (const rec of items.values()) {
      if (rec.layerIndex < 0) continue;
      const bob = Math.sin(elapsed * 2.1 + rec.phase) * 0.062;
      const yaw = rec.phase + elapsed * rec.spin;
      const swayZ = Math.sin(elapsed * 1.45 + rec.phase * 1.7) * 0.055;

      _p.set(rec.x, rec.y + rec.hoverY + bob, rec.z);
      _e.set(0, yaw, swayZ, 'YXZ');
      _q.setFromEuler(_e);
      _s.set(1, 1, 1);
      _m.compose(_p, _q, _s);

      if (rec.bucket === 'common') {
        commonLayer.mesh.setMatrixAt(rec.layerIndex, _m);
        commonTouch = true;
      } else if (rec.bucket === 'rare') {
        rareLayer.mesh.setMatrixAt(rec.layerIndex, _m);
        rareTouch = true;
      } else {
        setLayer.mesh.setMatrixAt(rec.layerIndex, _m);
        setTouch = true;
      }
    }

    if (commonTouch) commonLayer.mesh.instanceMatrix.needsUpdate = true;
    if (rareTouch) rareLayer.mesh.instanceMatrix.needsUpdate = true;
    if (setTouch) setLayer.mesh.instanceMatrix.needsUpdate = true;
  }

  function updateSparkles(dt) {
    let count = 0;

    for (let b = 0; b < MAX_BURSTS; b++) {
      const burst = bursts[b];
      if (!burst.active) continue;
      burst.age += dt;
      if (burst.age >= burst.maxLife) {
        burst.active = false;
        continue;
      }

      const age = burst.age;
      for (let i = 0; i < PARTICLES_PER_BURST; i++) {
        const pt = burst.parts[i];
        if (age >= pt.life) continue;
        const u = age / pt.life;

        let px, py, pz, sx, sy, sz, alpha;

        if (pt.mode === 0) {
          // Crisp jewel-like sunburst glints right at the pickup center
          const pop = Math.sin(Math.min(1, u * 1.35) * Math.PI);
          px = burst.x + pt.ox * (0.65 + u * 0.9);
          py = burst.y + pt.oy * (0.65 + u * 0.9) + u * 0.16;
          pz = burst.z + pt.oz * (0.65 + u * 0.9);
          const stretch = (0.72 + u * 1.05) * pt.baseScale;
          const thin = Math.max(0.18, (1 - u * 0.65) * 0.72) * pt.baseScale;
          sx = thin;
          sy = stretch;
          sz = thin;
          alpha = pop * (1 - u * 0.35);
          _e.set(pt.spinX, pt.spinY + age * 2.6, pt.spinZ, 'YXZ');
        } else if (pt.mode === 1) {
          // Outward + upward arcing star sparks with crisp twinkle
          const drag = 1 - Math.exp(-age * 2.8);
          const dScale = drag / 2.8;
          px = burst.x + pt.ox + pt.vx * dScale;
          py = burst.y + pt.oy + pt.vy * dScale - 0.85 * age * age;
          pz = burst.z + pt.oz + pt.vz * dScale;
          const env = Math.min(1, u * 6.5) * Math.pow(1 - u, 1.25);
          const twinkle = 0.72 + 0.28 * Math.sin(age * 26.0 + i * 1.9);
          const sc = pt.baseScale * env * twinkle;
          sx = sc;
          sy = sc;
          sz = sc;
          alpha = Math.min(1, env * 1.35);
          _e.set(pt.spinX + age * 5.2, pt.spinY + age * 6.4, pt.spinZ + age * 4.1, 'YXZ');
        } else {
          // Gentle rising luminous chime motes lingering softly upward
          const sway = Math.sin(age * 6.5 + i * 2.1) * 0.08;
          px = burst.x + pt.ox + pt.vx * age * 0.55 + sway;
          py = burst.y + pt.oy + pt.vy * age;
          pz = burst.z + pt.oz + pt.vz * age * 0.55 + Math.cos(age * 5.8 + i) * 0.08;
          const env = Math.min(1, u * 4.5) * Math.pow(1 - u, 1.35);
          const twinkle = 0.75 + 0.25 * Math.sin(age * 18.0 + i * 2.7);
          const sc = pt.baseScale * env * twinkle;
          sx = sc * 0.82;
          sy = sc * 1.18;
          sz = sc * 0.82;
          alpha = Math.min(1, env * 1.25);
          _e.set(0, pt.spinY + age * 3.8, 0, 'YXZ');
        }

        _p.set(px, py, pz);
        _q.setFromEuler(_e);
        _s.set(sx, sy, sz);
        _m.compose(_p, _q, _s);
        sparkleMesh.setMatrixAt(count, _m);

        const c3 = count * 3;
        sparkleColorArr[c3] = pt.r;
        sparkleColorArr[c3 + 1] = pt.g;
        sparkleColorArr[c3 + 2] = pt.b;
        sparkleAlphaArr[count] = alpha;
        count++;
      }
    }

    sparkleMesh.count = count;
    sparkleMesh.visible = count > 0;
    if (count > 0) {
      sparkleMesh.instanceMatrix.needsUpdate = true;
      sparkleColorAttr.needsUpdate = true;
      sparkleAlphaAttr.needsUpdate = true;
    }
  }

  function set(list) {
    if (disposed) return;
    items.clear();
    if (list && typeof list[Symbol.iterator] === 'function') {
      for (const raw of list) {
        if (!raw || raw.k == null) continue;
        const x = Number(raw.x);
        const y = Number(raw.y);
        const z = Number(raw.z);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
        const info = infoForKind(raw.kind, raw.set);
        const keyStr = String(raw.k);
        const phase = hashString(keyStr) * Math.PI * 2;
        _c.setHex(info.tint);
        const tintR = _c.r, tintG = _c.g, tintB = _c.b;
        _c.setHex(info.glow);
        const glowR = _c.r, glowG = _c.g, glowB = _c.b;

        items.set(raw.k, {
          k: raw.k,
          bucket: info.bucket,
          slot: info.slot,
          x, y, z,
          phase,
          hoverY: info.hoverY,
          beaconH: info.beaconH,
          discR: info.discR,
          spin: info.spin,
          tier: info.tier,
          tintR, tintG, tintB,
          glowR, glowG, glowB,
          layerIndex: -1,
        });
      }
    }
    itemsDirty = true;
    syncStaticAttrs();
    syncFindTransforms();
  }

  function remove(k) {
    if (disposed || !items.has(k)) return;
    items.delete(k);
    itemsDirty = true;
    syncStaticAttrs();
    syncFindTransforms();
  }

  function pickFx(x, y, z, kind) {
    if (disposed) return;
    const px = Number(x);
    const py = Number(y);
    const pz = Number(z);
    if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) return;

    const info = infoForKind(kind, null);
    const isSpecial = info.bucket !== 'common';

    // Prefer an inactive slot; otherwise recycle oldest slot in ring order
    let chosen = null;
    for (let i = 0; i < MAX_BURSTS; i++) {
      const idx = (nextBurstSlot + i) % MAX_BURSTS;
      if (!bursts[idx].active) {
        chosen = bursts[idx];
        nextBurstSlot = (idx + 1) % MAX_BURSTS;
        break;
      }
    }
    if (!chosen) {
      chosen = bursts[nextBurstSlot];
      nextBurstSlot = (nextBurstSlot + 1) % MAX_BURSTS;
    }

    chosen.active = true;
    chosen.age = 0;
    chosen.maxLife = isSpecial ? 1.05 : 0.90;
    chosen.x = px;
    chosen.y = py + info.hoverY;
    chosen.z = pz;

    const cMain = new THREE.Color(info.glow);
    const cGold = new THREE.Color(0xffe178);
    const cWhite = new THREE.Color(0xfff9e8);
    const cMix = new THREE.Color();

    for (let i = 0; i < PARTICLES_PER_BURST; i++) {
      const pt = chosen.parts[i];
      if (i < 4) {
        // 4 crisp burst star-rays right at pickup origin
        pt.mode = 0;
        const a = (i / 4) * Math.PI * 2 + rand01() * 0.35;
        pt.ox = Math.cos(a) * 0.14;
        pt.oy = (i % 2 === 0 ? 0.10 : -0.06);
        pt.oz = Math.sin(a) * 0.14;
        pt.vx = 0; pt.vy = 0; pt.vz = 0;
        pt.spinX = i === 0 ? 0 : (i === 1 ? Math.PI * 0.5 : Math.PI * 0.35);
        pt.spinY = a;
        pt.spinZ = i === 2 ? Math.PI * 0.5 : (i === 3 ? -Math.PI * 0.35 : 0);
        pt.baseScale = isSpecial ? 1.45 : 1.18;
        pt.life = 0.32;
        cMix.copy(cMain).lerp(cWhite, 0.55);
      } else if (i < 20) {
        // 16 lively arcing sparkle stars bursting outward and upward
        pt.mode = 1;
        const a = ((i - 4) / 16) * Math.PI * 2 + (rand01() - 0.5) * 0.35;
        const spd = (1.35 + rand01() * 1.45) * (isSpecial ? 1.18 : 1.0);
        pt.ox = Math.cos(a) * 0.08;
        pt.oy = (rand01() - 0.4) * 0.12;
        pt.oz = Math.sin(a) * 0.08;
        pt.vx = Math.cos(a) * spd;
        pt.vy = (1.45 + rand01() * 1.45) * (isSpecial ? 1.15 : 1.0);
        pt.vz = Math.sin(a) * spd;
        pt.spinX = rand01() * Math.PI * 2;
        pt.spinY = rand01() * Math.PI * 2;
        pt.spinZ = rand01() * Math.PI * 2;
        pt.baseScale = (0.72 + rand01() * 0.62) * (isSpecial ? 1.18 : 1.0);
        pt.life = 0.56 + rand01() * 0.28;
        const pick = i % 3;
        if (pick === 0) cMix.copy(cMain).lerp(cWhite, 0.18);
        else if (pick === 1) cMix.copy(cGold).lerp(cMain, 0.35);
        else cMix.copy(cWhite).lerp(cGold, 0.32);
      } else {
        // 8 softly rising chime motes floating higher so distant players see the pickup!
        pt.mode = 2;
        const a = ((i - 20) / 8) * Math.PI * 2 + rand01() * 0.5;
        const rad = 0.10 + rand01() * 0.22;
        pt.ox = Math.cos(a) * rad;
        pt.oy = rand01() * 0.16;
        pt.oz = Math.sin(a) * rad;
        pt.vx = Math.cos(a) * (0.28 + rand01() * 0.26);
        pt.vy = (1.05 + rand01() * 0.85) * (isSpecial ? 1.15 : 1.0);
        pt.vz = Math.sin(a) * (0.28 + rand01() * 0.26);
        pt.spinX = 0;
        pt.spinY = rand01() * Math.PI * 2;
        pt.spinZ = 0;
        pt.baseScale = (0.62 + rand01() * 0.44) * (isSpecial ? 1.15 : 1.0);
        pt.life = 0.72 + rand01() * 0.30;
        cMix.copy(i % 2 === 0 ? cMain : cGold).lerp(cWhite, 0.28);
      }
      pt.r = cMix.r;
      pt.g = cMix.g;
      pt.b = cMix.b;
    }

    // Immediately populate frame 0 of the burst so same-frame screenshots catch it cleanly
    updateSparkles(0);
  }

  function update(dt, _camera, nightFactor) {
    if (disposed) return;
    const safeDt = Math.min(Math.max(Number(dt) || 0, 0), 0.1);
    elapsed += safeDt;
    timeUniform.value = elapsed;

    const nf = Number.isFinite(nightFactor)
      ? Math.max(0, Math.min(1, nightFactor))
      : (typeof ctx?.nightFactor === 'function' ? Math.max(0, Math.min(1, Number(ctx.nightFactor()) || 0)) : 0);
    nightUniform.value = nf;

    if (itemsDirty) syncStaticAttrs();
    if (items.size > 0) syncFindTransforms();
    updateSparkles(safeDt);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    items.clear();
    if (scene) scene.remove(group);
    commonGeo.dispose();
    rareGeo.dispose();
    setGeo.dispose();
    beaconGeo.dispose();
    sparkleGeo.dispose();
    findMat.dispose();
    beaconMat.dispose();
    sparkleMat.dispose();
    commonLayer.mesh.dispose?.();
    rareLayer.mesh.dispose?.();
    setLayer.mesh.dispose?.();
    beaconMesh.dispose?.();
    sparkleMesh.dispose?.();
  }

  return {
    set,
    remove,
    pickFx,
    update,
    dispose,
    object: group,
    get drawCalls() {
      if (disposed) return 0;
      let calls = 0;
      if (commonLayer.mesh.visible && commonLayer.mesh.count > 0) calls++;
      if (rareLayer.mesh.visible && rareLayer.mesh.count > 0) calls++;
      if (setLayer.mesh.visible && setLayer.mesh.count > 0) calls++;
      if (beaconMesh.visible && beaconMesh.count > 0) calls++;
      if (sparkleMesh.visible && sparkleMesh.count > 0) calls++;
      return calls;
    },
  };
}
