// Procedural low-poly geometry builder for Wave 3C Christmas campus easter eggs.
// Strictly merged by material for minimal draw calls & GPU overhead:
//   - xmas_matte    (1 draw): evergreen tree, snowman, gift base, rooftop reindeer
//   - xmas_satin    (1 draw): golden star topper, glossy ornaments, reindeer collar bell, gift ribbons
//   - xmas_lights   (1 draw): warm string light bulbs (gentle shader twinkle, ZERO PointLights) + reindeer red nose
//   - xmas_gift_lid (1 draw): hinged animated gift lid + bow (subtle pre-open shimmer)
// Combined with xmas_avatar_scarf (1 draw) => 5 total draw calls (<= 6 budget) and < 6,000 triangles!
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const _col = new THREE.Color();
const _colB = new THREE.Color();
const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

function prepareColored(rawGeo, colorOrFn) {
  const g = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
  g.deleteAttribute('uv');
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const pos = g.getAttribute('position');
  const norm = g.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);
  if (typeof colorOrFn === 'function') {
    for (let i = 0; i < pos.count; i++) {
      colorOrFn(
        pos.getX(i), pos.getY(i), pos.getZ(i),
        norm.getX(i), norm.getY(i), norm.getZ(i),
        _col,
      );
      colors[i * 3] = _col.r;
      colors[i * 3 + 1] = _col.g;
      colors[i * 3 + 2] = _col.b;
    }
  } else {
    _col.setHex(colorOrFn);
    for (let i = 0; i < pos.count; i++) {
      colors[i * 3] = _col.r;
      colors[i * 3 + 1] = _col.g;
      colors[i * 3 + 2] = _col.b;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

function makeTransform(x, y, z, rotY = 0) {
  _e.set(0, rotY, 0);
  _q.setFromEuler(_e);
  _p.set(x, y, z);
  _s.set(1, 1, 1);
  return new THREE.Matrix4().compose(_p, _q, _s);
}

export const XMAS_MIN_PX = 1.1;      // a far string light is drawn at least this many pixels in radius
export const XMAS_NIGHT_GLOW = 1.6;  // a string light's glow at full night (it was 2.05)
const _view = new THREE.Vector2();

class BucketCollector {
  constructor() {
    this.matte = [];
    this.satin = [];
    this.lights = [];
  }
  push(bucket, rawGeo, colorOrFn, worldMatrix, phase = 0) {
    const g = prepareColored(rawGeo, colorOrFn);
    if (worldMatrix) g.applyMatrix4(worldMatrix);
    if (bucket === 'lights') {
      const n = g.getAttribute('position').count;
      const arr = new Float32Array(n);
      arr.fill(phase);
      g.setAttribute('aXmasPhase', new THREE.BufferAttribute(arr, 1));
      // each light's own middle and size, for the far-away rule in the lights' shader (see lightsMat below)
      g.computeBoundingSphere();
      const c = g.boundingSphere.center, r = g.boundingSphere.radius;
      const mid = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) mid.set([c.x, c.y, c.z, r], i * 4);
      g.setAttribute('aXmasMid', new THREE.BufferAttribute(mid, 4));
    }
    this[bucket].push(g);
    rawGeo.dispose();
  }
}

// ============================================================================
// 1. HOLIDAY TREE & WARM STRING LIGHTS ON THE QUAD (~6.2 m tall)
// ============================================================================
function buildFlutedBoughTier(topR, botR, height, lobes = 10, radialSegs = 20) {
  const g = new THREE.ConeGeometry(botR, height, radialSegs, 2, false);
  g.translate(0, height * 0.5, 0);
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const t = Math.max(0, Math.min(1, y / height)); // 0 = bottom rim, 1 = apex
    const r = Math.hypot(x, z);
    if (r > 1e-4) {
      const ang = Math.atan2(z, x);
      const lobe = 1 + (1 - t) * 0.14 * Math.cos(ang * lobes);
      // Slight graceful upward-tapered bough curve + drooping outer branch tips
      const targetR = (botR * (1 - t) + topR * t) * lobe;
      const scale = targetR / r;
      x *= scale;
      z *= scale;
      if (t < 0.08) y -= 0.10 * (0.5 + 0.5 * Math.cos(ang * lobes));
    } else if (t > 0.95) {
      y = height;
    }
    pos.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}

function build3DStar(outerR, innerR, depth) {
  const pts = 5;
  const ring = [];
  for (let i = 0; i < pts * 2; i++) {
    const a = (i * Math.PI) / pts + Math.PI / 2;
    const r = i % 2 === 0 ? outerR : innerR;
    ring.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  const pos = [];
  const fPeak = [0, 0, depth];
  const bPeak = [0, 0, -depth];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    // Front face (+z)
    pos.push(fPeak[0], fPeak[1], fPeak[2], a[0], a[1], 0, b[0], b[1], 0);
    // Back face (-z)
    pos.push(bPeak[0], bPeak[1], bPeak[2], b[0], b[1], 0, a[0], a[1], 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function addHolidayTree(col, placement) {
  const W = makeTransform(placement.x, placement.y, placement.z, placement.rotY);

  // Subtle crimson-and-cream tree base skirt sunk -0.10 m into the Quad lawn so zero gap appears on slope
  {
    const skirt = new THREE.CylinderGeometry(0.45, 1.62, 0.24, 14);
    skirt.translate(0, 0.02, 0);
    col.push('matte', skirt, (x, y, z, _nx, _ny, _nz, out) => {
      const r = Math.hypot(x, z);
      out.setHex(r > 1.38 ? 0xefe5d0 : 0x8e1d28);
    }, W);
    const trim = new THREE.TorusGeometry(1.56, 0.045, 5, 16);
    trim.rotateX(Math.PI / 2);
    trim.translate(0, 0.04, 0);
    col.push('satin', trim, 0xd8a842, W);
  }

  // Cedar trunk
  {
    const trunk = new THREE.CylinderGeometry(0.20, 0.30, 1.45, 8);
    trunk.translate(0, 0.68, 0);
    col.push('matte', trunk, 0x5c3c24, W);
  }

  // 6 richly layered scalloped evergreen pine tiers (~0.85 m .. 5.82 m)
  const tiers = [
    { y: 0.90, h: 1.38, botR: 2.26, topR: 0.78, rot: 0.00, lobes: 9 },
    { y: 1.78, h: 1.28, botR: 1.92, topR: 0.64, rot: 0.28, lobes: 8 },
    { y: 2.60, h: 1.18, botR: 1.56, topR: 0.50, rot: 0.56, lobes: 8 },
    { y: 3.38, h: 1.06, botR: 1.20, topR: 0.38, rot: 0.14, lobes: 7 },
    { y: 4.10, h: 0.96, botR: 0.86, topR: 0.24, rot: 0.44, lobes: 6 },
    { y: 4.76, h: 0.96, botR: 0.56, topR: 0.04, rot: 0.72, lobes: 5 },
  ];

  for (let ti = 0; ti < tiers.length; ti++) {
    const t = tiers[ti];
    const g = buildFlutedBoughTier(t.topR, t.botR, t.h, t.lobes, t.lobes * 2);
    g.rotateY(t.rot);
    g.translate(0, t.y, 0);
    col.push('matte', g, (_x, y, _z, _nx, ny, _nz, out) => {
      const f = Math.max(0, Math.min(1, (y - t.y) / t.h));
      // Deep alpine pine below, brighter fresh needles on upper sunlit boughs + subtle frost kiss
      out.setHex(0x164228);
      _colB.setHex(ny > 0.45 ? 0x2c683d : 0x1e5332);
      out.lerp(_colB, 0.35 + f * 0.55);
      if (ny > 0.62 && f > 0.42) {
        _colB.setHex(0xdbe8ec);
        out.lerp(_colB, 0.22);
      }
    }, W);
  }

  // Warm draped string light swags spiraling up the tree (garland cord + glowing bulbs)
  // Helper for tree outer radius at height y
  const treeRadiusAt = (y) => {
    const u = Math.max(0, Math.min(1, (y - 0.95) / 4.55));
    return 2.18 * (1 - u * 0.84) + 0.12;
  };

  const bulbPalette = [0xffd37a, 0xffe8ad, 0xff6b4a, 0xfff3d4, 0xffc65c];
  const strandTurns = 4.2;
  const bulbCount = 64;
  const cordPts = [];
  for (let i = 0; i <= bulbCount; i++) {
    const u = i / bulbCount;
    const baseY = 1.05 + u * 4.22;
    const ang = u * Math.PI * 2 * strandTurns;
    // Gentle catenary dip between branch supports (8 scallops per turn)
    const sag = -0.10 * Math.abs(Math.sin(ang * 4.0)) * (1 - u * 0.5);
    const y = baseY + sag;
    const r = treeRadiusAt(y) + 0.05;
    const bx = Math.cos(ang) * r;
    const bz = Math.sin(ang) * r;
    cordPts.push(new THREE.Vector3(bx, y, bz));

    if (i < bulbCount) {
      const bulb = new THREE.OctahedronGeometry(0.055 - u * 0.012, 0);
      bulb.translate(bx, y - 0.03, bz);
      col.push('lights', bulb, bulbPalette[i % bulbPalette.length], W, (i * 0.6180339887) % 1);
    }
  }
  // Single slender festive gold-green draped garland ribbon following the light strand
  {
    const curve = new THREE.CatmullRomCurve3(cordPts);
    const garland = new THREE.TubeGeometry(curve, 36, 0.022, 3, false);
    col.push('matte', garland, 0x26482e, W);
  }

  // Glossy crimson, Nevada-silver, and warm gold ornaments nestled on outer bough tips
  const ornPalette = [0xc9202e, 0xd8dee6, 0xe5b548, 0xb21e2b, 0xf2c962, 0xc3cbd6];
  const ornSpecs = [
    { y: 1.24, count: 7, phase: 0.20, r: 0.105 },
    { y: 2.08, count: 6, phase: 0.65, r: 0.098 },
    { y: 2.90, count: 5, phase: 0.10, r: 0.092 },
    { y: 3.68, count: 4, phase: 0.50, r: 0.084 },
    { y: 4.40, count: 4, phase: 0.90, r: 0.074 },
  ];
  let ornIdx = 0;
  for (const row of ornSpecs) {
    const rad = treeRadiusAt(row.y) - 0.03;
    for (let k = 0; k < row.count; k++) {
      const a = (k / row.count) * Math.PI * 2 + row.phase;
      const ox = Math.cos(a) * rad;
      const oz = Math.sin(a) * rad;
      const orb = new THREE.OctahedronGeometry(row.r, 1); // 32 tris, crisp satin facets
      orb.translate(ox, row.y, oz);
      col.push('satin', orb, ornPalette[ornIdx % ornPalette.length], W);
      ornIdx++;
    }
  }

  // Golden 5-pointed star topper + subtle glowing heart at ~6.02 m
  {
    const spire = new THREE.CylinderGeometry(0.024, 0.038, 0.32, 6);
    spire.translate(0, 5.72, 0);
    col.push('satin', spire, 0xe5b84b, W);

    const star = build3DStar(0.36, 0.15, 0.09);
    star.translate(0, 6.02, 0);
    col.push('satin', star, 0xf6ca54, W);

    // Warm golden beacon jewel inside star center (twinkles softly at dusk)
    const starGlow = new THREE.OctahedronGeometry(0.11, 0);
    starGlow.translate(0, 6.02, 0);
    col.push('lights', starGlow, 0xffe48f, W);
  }
}

// ============================================================================
// 2. SCARFED SNOWMAN AT MANZANITA LAKE SE COVE
// ============================================================================
function addScarfedSnowman(col, placement) {
  const W = makeTransform(placement.x, placement.y, placement.z, placement.rotY);

  // Subtle snow drift pad sinking -0.14 m into the lakeside knoll so zero gap appears on slope
  {
    const drift = new THREE.CylinderGeometry(0.58, 0.84, 0.24, 12);
    drift.translate(0, -0.02, 0);
    col.push('matte', drift, 0xe8eff5, W);
  }

  // 3 sculpted snow spheres with crisp cool-blue ambient underside shading
  const snowColor = (_x, _y, _z, _nx, ny, _nz, out) => {
    out.setHex(0xd2e1ee);
    _colB.setHex(0xf6f9fc);
    out.lerp(_colB, Math.max(0, Math.min(1, ny * 0.55 + 0.52)));
  };

  const tiers = [
    { r: 0.46, y: 0.36, sx: 1.04, sy: 0.90, sz: 1.04 },
    { r: 0.34, y: 0.92, sx: 1.02, sy: 0.94, sz: 1.02 },
    { r: 0.23, y: 1.37, sx: 1.00, sy: 0.98, sz: 1.00 },
  ];
  for (const s of tiers) {
    const g = new THREE.SphereGeometry(s.r, 10, 8);
    g.scale(s.sx, s.sy, s.sz);
    g.translate(0, s.y, 0);
    col.push('matte', g, snowColor, W);
  }

  // Knitted Nevada-blue (#003366) & Nevada-silver (#b9c3ce) striped scarf with hanging tails
  const NV_BLUE = 0x0b3564;
  const NV_SILVER = 0xc5cdd6;
  {
    const wrap = new THREE.TorusGeometry(0.225, 0.058, 6, 14);
    wrap.rotateX(Math.PI / 2);
    wrap.translate(0, 1.18, 0);
    col.push('matte', wrap, (x, _y, z, _nx, _ny, _nz, out) => {
      const a = Math.atan2(z, x);
      out.setHex(Math.cos(a * 6) > 0.15 ? NV_BLUE : NV_SILVER);
    }, W);

    // Side scarf knot
    const knot = new THREE.SphereGeometry(0.068, 7, 5);
    knot.translate(0.12, 1.14, 0.23);
    col.push('matte', knot, NV_BLUE, W);

    // Two hanging scarf tails draping down front-right chest (+z is snowman's front)
    const tails = [
      { x0: 0.12, x1: 0.18, yTop: 1.11, yBot: 0.68, zTop: 0.27, zBot: 0.36, w: 0.105, tilt: -0.14 },
      { x0: 0.05, x1: 0.01, yTop: 1.10, yBot: 0.78, zTop: 0.28, zBot: 0.37, w: 0.090, tilt: 0.12 },
    ];
    for (const tl of tails) {
      const segs = 4;
      const len = tl.yTop - tl.yBot;
      for (let i = 0; i < segs; i++) {
        const tm = (i + 0.5) / segs;
        const b = new THREE.BoxGeometry(tl.w, len / segs + 0.01, 0.032);
        b.rotateX(-0.22);
        b.rotateZ(tl.tilt);
        b.translate(
          tl.x0 + (tl.x1 - tl.x0) * tm,
          tl.yTop - len * tm,
          tl.zTop + (tl.zBot - tl.zTop) * tm,
        );
        col.push('matte', b, i % 2 === 0 ? NV_BLUE : NV_SILVER, W);
      }
      // Fringe tip
      const fr = new THREE.BoxGeometry(tl.w * 0.9, 0.05, 0.02);
      fr.rotateZ(tl.tilt);
      fr.translate(tl.x1, tl.yBot - 0.025, tl.zBot);
      col.push('matte', fr, NV_SILVER, W);
    }
  }

  // Carrot nose pointing cheerfully forward (+z)
  {
    const carrot = new THREE.ConeGeometry(0.038, 0.24, 7);
    carrot.rotateX(Math.PI / 2 + 0.06);
    carrot.translate(0, 1.38, 0.31);
    col.push('matte', carrot, 0xe86a1f, W);
  }

  // Coal eyes, pebble smile & 3 buttons
  const coals = [
    [-0.085, 1.44, 0.205, 0.026],
    [0.085, 1.44, 0.205, 0.026],
    [-0.09, 1.32, 0.205, 0.016],
    [-0.045, 1.295, 0.218, 0.016],
    [0.0, 1.288, 0.222, 0.016],
    [0.045, 1.295, 0.218, 0.016],
    [0.09, 1.32, 0.205, 0.016],
    [0.0, 1.03, 0.33, 0.030],
    [0.0, 0.90, 0.345, 0.030],
    [0.0, 0.77, 0.32, 0.030],
  ];
  for (const [cx, cy, cz, cr] of coals) {
    const c = new THREE.OctahedronGeometry(cr, 0);
    c.translate(cx, cy, cz);
    col.push('matte', c, 0x1d2026, W);
  }

  // Branching dark-wood twig arms with forked fingers
  for (const side of [-1, 1]) {
    const main = new THREE.CylinderGeometry(0.014, 0.022, 0.56, 5);
    main.rotateZ(side * -1.16);
    main.rotateY(side * 0.25);
    main.translate(side * 0.52, 1.05, 0.05);
    col.push('matte', main, 0x4b3320, W);

    for (const [angZ, len, dy] of [[side * -0.58, 0.16, 0.08], [side * -1.55, 0.14, -0.02]]) {
      const twig = new THREE.CylinderGeometry(0.008, 0.012, len, 4);
      twig.rotateZ(angZ);
      twig.translate(side * 0.76, 1.15 + dy, 0.10);
      col.push('matte', twig, 0x4b3320, W);
    }
  }

  // Cozy Nevada-blue knit beanie with silver cuff & pom-pom (tilted playfully!)
  {
    const hatM = new THREE.Matrix4().compose(
      new THREE.Vector3(0, 1.54, -0.02),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.22, 0, 0.14)),
      new THREE.Vector3(1, 1, 1),
    );
    hatM.premultiply(W);

    const cuff = new THREE.TorusGeometry(0.205, 0.045, 6, 12);
    cuff.rotateX(Math.PI / 2);
    col.push('matte', cuff, NV_SILVER, hatM);

    const dome = new THREE.SphereGeometry(0.208, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.58);
    dome.scale(1.0, 1.12, 1.0);
    col.push('matte', dome, NV_BLUE, hatM);

    const pom = new THREE.OctahedronGeometry(0.062, 1);
    pom.translate(0, 0.255, 0);
    col.push('matte', pom, NV_SILVER, hatM);
  }
}

// ============================================================================
// 3. HIDDEN HOLIDAY GIFT BOX (STATIC BASE + DYNAMIC HINGED LID)
// ============================================================================
function addGiftBoxBase(col, placement) {
  const W = makeTransform(placement.x, placement.y, placement.z, placement.rotY);

  // Subtle snow & holly pine resting pad sunk -0.03 m into lawn
  {
    const pad = new THREE.CylinderGeometry(0.46, 0.56, 0.06, 10);
    pad.translate(0, 0.00, 0);
    col.push('matte', pad, 0x1e4d2e, W);
  }

  // Crimson wrapped box walls (hollow-topped visual: dark inner lining recessed cleanly below rim)
  {
    const box = new THREE.BoxGeometry(0.64, 0.44, 0.64);
    box.translate(0, 0.22, 0);
    col.push('matte', box, (x, y, z, _nx, ny, _nz, out) => {
      if (ny > 0.7 && y > 0.40 && Math.abs(x) < 0.28 && Math.abs(z) < 0.28) {
        out.setHex(0x2d1016); // cozy dark velvet interior when lid opens
      } else {
        out.setHex(0xb31d2b);
      }
    }, W);
  }

  // Satin gold vertical cross-ribbons on all 4 sides
  {
    const ribA = new THREE.BoxGeometry(0.11, 0.445, 0.655);
    ribA.translate(0, 0.22, 0);
    col.push('satin', ribA, 0xebc052, W);

    const ribB = new THREE.BoxGeometry(0.655, 0.445, 0.11);
    ribB.translate(0, 0.22, 0);
    col.push('satin', ribB, 0xebc052, W);

    // Subtle glowing gold treasure cushion nestled inside box top (revealed when lid opens!)
    const insideGlow = new THREE.OctahedronGeometry(0.11, 0);
    insideGlow.scale(1.4, 0.45, 1.4);
    insideGlow.translate(0, 0.45, 0);
    col.push('lights', insideGlow, 0xffe49a, W);
  }
}

/** Build the single dynamic gift-lid + 3D bow mesh pivoted along the back-top hinge edge. */
function buildGiftLidMesh(placement) {
  const parts = [];
  const pushPart = (rawGeo, hex) => {
    parts.push(prepareColored(rawGeo, hex));
    rawGeo.dispose();
  };

  // Hinge pivot sits at local (0, 0, 0) corresponding to box back-top edge (0, 0.44, -0.34).
  // So lid center sits forward at z = +0.34!
  const cz = 0.34;

  // Wrapped crimson overhanging lid
  const lid = new THREE.BoxGeometry(0.70, 0.11, 0.70);
  lid.translate(0, 0.055, cz);
  pushPart(lid, 0xc2202f);

  // Satin gold cross-ribbons over the lid
  const r1 = new THREE.BoxGeometry(0.115, 0.122, 0.715);
  r1.translate(0, 0.056, cz);
  pushPart(r1, 0xf0c75a);

  const r2 = new THREE.BoxGeometry(0.715, 0.122, 0.115);
  r2.translate(0, 0.056, cz);
  pushPart(r2, 0xf0c75a);

  // Sculpted 4-loop festive bow + central knot on top of lid
  const knot = new THREE.SphereGeometry(0.068, 7, 5);
  knot.scale(1.1, 0.85, 1.1);
  knot.translate(0, 0.155, cz);
  pushPart(knot, 0xf5d068);

  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const loop = new THREE.TorusGeometry(0.095, 0.028, 4, 8);
    loop.scale(1.25, 0.72, 0.85);
    loop.rotateZ(0.32);
    loop.rotateY(a);
    loop.translate(Math.cos(a) * 0.095, 0.195, cz - Math.sin(a) * 0.095);
    pushPart(loop, i % 2 === 0 ? 0xf6cf60 : 0xe3b142);
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  merged.computeBoundingSphere();

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.42,
    metalness: 0.28,
    emissive: new THREE.Color(0xffe08a),
    emissiveIntensity: 0.14,
  });

  const mesh = new THREE.Mesh(merged, mat);
  mesh.name = 'xmas_gift_lid';
  mesh.castShadow = false;
  mesh.receiveShadow = true;

  // Place pivot in world space at back-top hinge edge of box
  const pivot = new THREE.Group();
  pivot.name = 'xmas_gift_lid_pivot';
  const hingeLocal = new THREE.Vector3(0, 0.44, -0.34);
  hingeLocal.applyAxisAngle(new THREE.Vector3(0, 1, 0), placement.rotY);
  pivot.position.set(placement.x + hingeLocal.x, placement.y + hingeLocal.y, placement.z + hingeLocal.z);
  pivot.rotation.y = placement.rotY;
  pivot.add(mesh);

  const triangles = Math.round((merged.getAttribute('position')?.count || 0) / 3);
  return { pivot, mesh, mat, triangles };
}

// ============================================================================
// 4. ROOFTOP REINDEER ON MORRILL HALL'S UPPER FLAT MANSARD DECK
// ============================================================================
function addRooftopReindeer(col, placement) {
  const W = makeTransform(placement.x, placement.y, placement.z, placement.rotY);

  const COAT_MAIN = 0x7b4e2d;
  const COAT_DARK = 0x5d391e;
  const CHEST_CREAM = 0xe8dcc5;
  const HOOF_DARK = 0x221d1a;
  const ANTLER_BONE = 0xd9cdb5;
  const COLLAR_RED = 0xb81e2c;

  // Sculpted torso (local +z is forward toward head, y=0 is exact roof deck hoof plane!)
  {
    const body = new THREE.SphereGeometry(0.32, 10, 7);
    body.scale(0.84, 0.90, 1.72);
    body.translate(0, 0.78, 0.0);
    col.push('matte', body, (_x, y, z, _nx, ny, _nz, out) => {
      if (y < 0.62 || (z > 0.30 && ny < 0.2)) out.setHex(CHEST_CREAM);
      else if (ny > 0.45) out.setHex(COAT_DARK);
      else out.setHex(COAT_MAIN);
    }, W);

    // Fluffy cream winter chest ruff
    const ruff = new THREE.SphereGeometry(0.22, 8, 6);
    ruff.scale(0.95, 1.05, 0.92);
    ruff.translate(0, 0.80, 0.42);
    col.push('matte', ruff, CHEST_CREAM, W);

    // Cute uplifted white-tipped tail
    const tail = new THREE.ConeGeometry(0.065, 0.22, 6);
    tail.rotateX(-0.85);
    tail.translate(0, 0.93, -0.54);
    col.push('matte', tail, 0xf2ede3, W);
  }

  // 4 slender 2-segment legs with dark hooves planted EXACTLY flush at y = 0.00!
  const legs = [
    { x: -0.15, z: 0.34, pitchU: -0.06, pitchL: 0.05 }, // front-left
    { x: 0.15, z: 0.36, pitchU: 0.10, pitchL: -0.08 },  // front-right (subtle alert step)
    { x: -0.16, z: -0.34, pitchU: 0.12, pitchL: -0.10 }, // back-left
    { x: 0.16, z: -0.32, pitchU: -0.06, pitchL: 0.06 },  // back-right
  ];
  for (const lg of legs) {
    // Upper leg (y = 0.34..0.72)
    const up = new THREE.CylinderGeometry(0.052, 0.072, 0.40, 6);
    up.rotateX(lg.pitchU);
    up.translate(lg.x, 0.54, lg.z);
    col.push('matte', up, COAT_MAIN, W);

    // Lower cannon leg (y = 0.07..0.38)
    const lo = new THREE.CylinderGeometry(0.036, 0.048, 0.33, 6);
    lo.rotateX(lg.pitchL);
    lo.translate(lg.x, 0.23, lg.z + lg.pitchU * 0.06);
    col.push('matte', lo, COAT_DARK, W);

    // Flat-bottomed dark hoof seated flush at y = 0.00..0.08!
    const hoof = new THREE.CylinderGeometry(0.042, 0.052, 0.08, 6);
    hoof.translate(lg.x, 0.04, lg.z + lg.pitchU * 0.06);
    col.push('matte', hoof, HOOF_DARK, W);
  }

  // Arched neck + sculpted head + expressive muzzle + ears + eyes
  {
    const neck = new THREE.CylinderGeometry(0.115, 0.165, 0.46, 8);
    neck.rotateX(0.38);
    neck.translate(0, 1.02, 0.49);
    col.push('matte', neck, (_x, _y, z, _nx, _ny, _nz, out) => {
      out.setHex(z > 0.54 ? CHEST_CREAM : COAT_MAIN);
    }, W);

    // Skull
    const skull = new THREE.SphereGeometry(0.145, 8, 6);
    skull.scale(0.86, 0.92, 1.15);
    skull.translate(0, 1.25, 0.62);
    col.push('matte', skull, COAT_MAIN, W);

    // Tapered muzzle
    const snout = new THREE.CylinderGeometry(0.064, 0.102, 0.24, 7);
    snout.rotateX(Math.PI / 2 + 0.12);
    snout.translate(0, 1.21, 0.79);
    col.push('matte', snout, 0x9c6e49, W);

    // Subtle glowing warm crimson-red holiday nose! (lights bucket, no trademarked names)
    const nose = new THREE.OctahedronGeometry(0.056, 1);
    nose.translate(0, 1.205, 0.925);
    col.push('lights', nose, 0xff3b30, W);

    // Alert swept-back ears
    for (const s of [-1, 1]) {
      const ear = new THREE.ConeGeometry(0.046, 0.17, 5);
      ear.rotateZ(s * -0.75);
      ear.rotateX(-0.35);
      ear.translate(s * 0.14, 1.35, 0.56);
      col.push('matte', ear, COAT_DARK, W);

      // Dark glossy eyes
      const eye = new THREE.OctahedronGeometry(0.022, 0);
      eye.translate(s * 0.095, 1.27, 0.70);
      col.push('matte', eye, 0x161414, W);
    }
  }

  // Symmetrical branched antlers (sweeping up & forward to ~1.68 m)
  const addBranch = (x0, y0, z0, x1, y1, z1, r0, r1) => {
    const a = new THREE.Vector3(x0, y0, z0);
    const b = new THREE.Vector3(x1, y1, z1);
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    if (len < 1e-4) return;
    const g = new THREE.CylinderGeometry(r1, r0, len, 5);
    g.translate(0, len * 0.5, 0);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    g.applyMatrix4(new THREE.Matrix4().compose(a, q, new THREE.Vector3(1, 1, 1)));
    col.push('matte', g, ANTLER_BONE, W);
  };

  for (const s of [-1, 1]) {
    // Main beam: skull -> mid-crown -> upper sweep
    addBranch(s * 0.06, 1.35, 0.59, s * 0.17, 1.54, 0.55, 0.024, 0.018);
    addBranch(s * 0.17, 1.54, 0.55, s * 0.25, 1.66, 0.67, 0.018, 0.010);
    // Brow tine sweeping forward
    addBranch(s * 0.12, 1.45, 0.57, s * 0.13, 1.52, 0.72, 0.014, 0.008);
    // Upper fork tines
    addBranch(s * 0.17, 1.54, 0.55, s * 0.29, 1.69, 0.53, 0.014, 0.007);
    addBranch(s * 0.22, 1.61, 0.62, s * 0.18, 1.72, 0.71, 0.011, 0.006);
  }

  // Festive crimson collar + shiny silver-gold bell hanging beneath throat
  {
    const collar = new THREE.TorusGeometry(0.165, 0.032, 6, 12);
    collar.rotateX(Math.PI / 2 + 0.36);
    collar.translate(0, 0.99, 0.48);
    col.push('matte', collar, COLLAR_RED, W);

    const bell = new THREE.OctahedronGeometry(0.056, 1);
    bell.translate(0, 0.89, 0.62);
    col.push('satin', bell, 0xe8d080, W);
  }
}

// ============================================================================
// PUBLIC BUILDER: ASSEMBLE ALL STATIC + DYNAMIC CAMPUS CHRISTMAS MESHES
// ============================================================================
export function createXmasSceneMeshes(placements, { quality = 'high' } = {}) {
  const col = new BucketCollector();

  addHolidayTree(col, placements.tree);
  addScarfedSnowman(col, placements.snowman);
  addGiftBoxBase(col, placements.gift);
  addRooftopReindeer(col, placements.reindeer);

  const root = new THREE.Group();
  root.name = 'xmas:root';

  const matteGeo = mergeGeometries(col.matte, false);
  const satinGeo = mergeGeometries(col.satin, false);
  const lightsGeo = mergeGeometries(col.lights, false);
  for (const g of col.matte) g.dispose();
  for (const g of col.satin) g.dispose();
  for (const g of col.lights) g.dispose();

  const matteMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.03,
  });

  const satinMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.24,
    metalness: 0.68,
  });

  // Warm string lights + reindeer red nose: soft night twinkle via vertex-color emissive shader (ZERO PointLights!)
  const twinkleUniforms = {
    uXmasTime: { value: 0 },
    uXmasNight: { value: 0 },
    uXmasView: { value: 450 }, // half the drawing buffer's height, pixels
  };
  const lightsMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.32,
    metalness: 0.05,
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 1.0,
  });
  // A bulb is 5 cm: from across the Quad it is smaller than a pixel, so drawn as it is a pixel catches it in one frame
  // and misses it in the next, and it flashes at full glow (with a flashing halo around it where the frame has bloom)
  // while the camera moves. A far light is drawn at least XMAS_MIN_PX pixels in radius instead, with its glow divided
  // by how much it was enlarged: the same light over more pixels, steady.
  lightsMat.onBeforeCompile = (shader) => {
    shader.uniforms.uXmasTime = twinkleUniforms.uXmasTime;
    shader.uniforms.uXmasNight = twinkleUniforms.uXmasNight;
    shader.uniforms.uXmasView = twinkleUniforms.uXmasView;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aXmasPhase;\nattribute vec4 aXmasMid;\nuniform float uXmasView;\nvarying float vXmasPhase;\nvarying float vXmasK;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vXmasPhase = aXmasPhase;
{
  vec4 xv = modelViewMatrix * vec4(aXmasMid.xyz, 1.0);
  float xpx = aXmasMid.w * uXmasView * projectionMatrix[1][1] / max(0.1, -xv.z);
  float grow = max(1.0, ${XMAS_MIN_PX.toFixed(1)} / max(xpx, 1e-4));
  transformed = aXmasMid.xyz + (transformed - aXmasMid.xyz) * grow;
  vXmasK = 1.0 / (grow * grow);
}`);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying float vXmasPhase;\nvarying float vXmasK;\nuniform float uXmasTime;\nuniform float uXmasNight;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  float tw = 0.78 + 0.22 * sin(uXmasTime * (1.8 + vXmasPhase * 1.5) + vXmasPhase * 6.28318);
  float glow = mix(0.42, ${XMAS_NIGHT_GLOW.toFixed(2)}, smoothstep(0.08, 0.55, uXmasNight)) * tw;
  totalEmissiveRadiance += diffuseColor.rgb * glow * vXmasK;
}`,
      );
  };
  lightsMat.customProgramCacheKey = () => 'xmas_lights_twinkle_v3';

  const matteMesh = new THREE.Mesh(matteGeo, matteMat);
  matteMesh.name = 'xmas_matte';
  matteMesh.receiveShadow = true;

  const satinMesh = new THREE.Mesh(satinGeo, satinMat);
  satinMesh.name = 'xmas_satin';
  satinMesh.receiveShadow = true;

  const lightsMesh = new THREE.Mesh(lightsGeo, lightsMat);
  lightsMesh.name = 'xmas_lights';
  lightsMesh.onBeforeRender = (renderer) => { twinkleUniforms.uXmasView.value = renderer.getDrawingBufferSize(_view).y / 2; };
  lightsMesh.castShadow = false;
  lightsMesh.receiveShadow = false;

  const giftLid = buildGiftLidMesh(placements.gift);

  root.add(matteMesh, satinMesh, lightsMesh, giftLid.pivot);

  const staticMeshes = [matteMesh, satinMesh, lightsMesh];
  const allMeshes = [matteMesh, satinMesh, lightsMesh, giftLid.mesh];

  function applyQuality(q) {
    const cast = q !== 'low';
    matteMesh.castShadow = cast;
    satinMesh.castShadow = false;
    lightsMesh.castShadow = false;
    giftLid.mesh.castShadow = cast;
  }
  applyQuality(quality);

  const triOf = (g) => Math.round((g.getAttribute('position')?.count || 0) / 3);
  const triangles = triOf(matteGeo) + triOf(satinGeo) + triOf(lightsGeo) + giftLid.triangles;

  return {
    root,
    matteMesh,
    satinMesh,
    lightsMesh,
    giftLid,
    staticMeshes,
    allMeshes,
    twinkleUniforms,
    drawCalls: allMeshes.length, // 4 (3 static + 1 dynamic gift lid)
    triangles,
    pointLights: 0,
    applyQuality,
    updateVisuals(timeSec, nightFactor, giftOpenT) {
      twinkleUniforms.uXmasTime.value = timeSec;
      twinkleUniforms.uXmasNight.value = nightFactor;
      // Subtle warm shimmer on unopened gift lid; smooth celebratory swing open when claimed
      const openEase = 1 - Math.pow(1 - Math.max(0, Math.min(1, giftOpenT)), 3);
      giftLid.mesh.rotation.x = -openEase * 1.78;
      if (giftOpenT <= 0) {
        const shimmer = 0.14 + 0.16 * (0.5 + 0.5 * Math.sin(timeSec * 3.1)) + nightFactor * 0.25;
        giftLid.mat.emissiveIntensity = shimmer;
      } else {
        // Brief sparkle burst as it opens, then rests calm
        const burst = giftOpenT < 1 ? Math.sin(giftOpenT * Math.PI) * 0.9 : 0.04;
        giftLid.mat.emissiveIntensity = burst;
      }
    },
    dispose() {
      if (root.parent) root.parent.remove(root);
      matteGeo.dispose();
      satinGeo.dispose();
      lightsGeo.dispose();
      matteMat.dispose();
      satinMat.dispose();
      lightsMat.dispose();
      giftLid.mesh.geometry.dispose();
      giftLid.mat.dispose();
    },
  };
}
