// Lane N (night/c-ground) Sierra trees & December winter planting builder:
// - 1 compact WebGL 2 DataArrayTexture (256x256x4 high = 1.33 MiB, 128x128x4 low = 0.33 MiB)
//   with ZERO mipmap atlas bleed across 4 distinct species/season silhouettes:
//     Layer 0: Painterly Sierra broadleaf foliage clusters (late-December russet/amber/olive)
//     Layer 1: Sculptural December bare winter branch crowns (delicate forking twigs + sparse clinging leaves)
//     Layer 2: Tiered Sierra Ponderosa pine / Deodar cedar drooping boughs (true conical silhouette)
//     Layer 3: Columnar blue spruce / juniper-cypress upright needle tufts & evergreen shrubs
// - Outward dome/conical vertex normals + baked inner-bottom canopy AO (eliminates intersecting plane seams!)
// - Root-flared, tapering, Y-forked trunks with per-instance species bark variation (elm, pine, oak)
// - Pop-free 18 m continuous GPU LOD crossfade via complementary IGN screen-door masks + matched far silhouettes
// - Custom alpha-tested depth materials so bare winter elms & conifers cast real branch/needle shadows!
// - Zero extra draw calls vs main (exact same 5 InstancedMeshes: nearLeaf, nearCone, nearTrunk, farLeaf, farCone)

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clearPlantingPoint } from '../../world/placement.js';
import { analyzeFootprint } from '../../landmarks/lib.js';

const TREE_NEAR_R = { high: 260, medium: 235, low: 185 };
const TREE_FADE_BAND = 18; // continuous GPU 18 m complementary IGN crossfade band
const TREE_REBUCKET_DIST = 8; // spatial rebucket hysteresis (< pad=10 so trees are always in both buffers across the band!)
const TREE_REBUCKET_PAD = 10;
const TREE_NEAR_CAP = { high: 7000, medium: 5500, low: 2400 };
const TREE_CAP_MAX = 7000;

function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function clamp255(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function rgb(r, g, b, a = 1) {
  return `rgba(${clamp255(r)},${clamp255(g)},${clamp255(b)},${a})`;
}

// Smooth spatial hash (gives realistic species groves across campus & neighborhoods)
function groveNoise(x, z) {
  const s1 = Math.sin(x * 0.017 + z * 0.013) * 0.5 + 0.5;
  const s2 = Math.sin(x * 0.041 - z * 0.037 + 1.9) * 0.5 + 0.5;
  return s1 * 0.62 + s2 * 0.38;
}

// ============================================================================
// 1. PROCEDURAL 4-LAYER FOLIAGE & WINTER-BRANCH DataArrayTexture
// ============================================================================
function paintBroadleafSpray(ctx, rng) {
  const S = 512, cx = 256, cy = 256;
  ctx.clearRect(0, 0, S, S);
  // Subtle dark woody inner twig hints at the cluster core
  ctx.strokeStyle = 'rgba(54,42,32,0.72)';
  ctx.lineCap = 'round';
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + (rng() - 0.5) * 0.4;
    const len = 75 + rng() * 65;
    ctx.lineWidth = 4 + rng() * 4;
    ctx.beginPath();
    ctx.moveTo(cx, cy + 28);
    ctx.quadraticCurveTo(cx + Math.cos(a) * len * 0.5, cy + Math.sin(a) * len * 0.45, cx + Math.cos(a) * len, cy + Math.sin(a) * len);
    ctx.stroke();
  }
  // Multi-scale crisp painterly leaf clusters (lush late-December canopy with dappled gaps)
  const layers = [
    { count: 115, rMin: 18, rMax: 33, spread: 192, vMin: 170, vMax: 204 },
    { count: 165, rMin: 12, rMax: 24, spread: 204, vMin: 202, vMax: 236 },
    { count: 135, rMin: 8, rMax: 18, spread: 198, vMin: 228, vMax: 255 },
  ];
  for (const L of layers) {
    for (let i = 0; i < L.count; i++) {
      const a = rng() * Math.PI * 2;
      const rad = Math.pow(rng(), 0.62) * L.spread;
      const lx = cx + Math.cos(a) * rad;
      const ly = cy + Math.sin(a) * rad * 0.94;
      const topBias = Math.max(0, Math.min(1, 1.0 - ly / S));
      const v = L.vMin + (L.vMax - L.vMin) * (0.35 + 0.65 * topBias) + (rng() - 0.5) * 20;
      const rw = L.rMin + rng() * (L.rMax - L.rMin);
      const rh = rw * (0.48 + rng() * 0.34);
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(a + (rng() - 0.5) * 1.1);
      ctx.fillStyle = rgb(v * 0.99, v * 1.01, v * 0.93, 0.98);
      ctx.beginPath();
      // Pointed organic leaf silhouette instead of plain blobby ovals
      ctx.moveTo(-rw, 0);
      ctx.quadraticCurveTo(-rw * 0.15, -rh, rw, 0);
      ctx.quadraticCurveTo(-rw * 0.15, rh, -rw, 0);
      ctx.fill();
      ctx.restore();
    }
  }
}

function paintWinterBareBranches(ctx, rng) {
  const S = 512;
  ctx.clearRect(0, 0, S, S);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Recursive architectural winter deciduous branch crown (bottom center fanning upward & out!)
  function branch(x, y, ang, len, width, depth) {
    const bend = (rng() - 0.5) * 0.32;
    const mx = x + Math.cos(ang + bend * 0.5) * len * 0.52;
    const my = y + Math.sin(ang + bend * 0.5) * len * 0.52;
    const ex = x + Math.cos(ang + bend) * len;
    const ey = y + Math.sin(ang + bend) * len;
    const shade = 188 + (1 - ey / S) * 56 + depth * 6;
    ctx.strokeStyle = rgb(shade * 1.02, shade * 0.97, shade * 0.90, 1.0);
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(mx, my, ex, ey);
    ctx.stroke();

    if (depth >= 4 || len < 20) {
      // Fine terminal winter twigs (bold enough to survive 128x128 low-quality mipmaps on phones!)
      const twigs = 2 + (rng() > 0.40 ? 1 : 0);
      for (let t = 0; t < twigs; t++) {
        const ta = ang + bend + (t - (twigs - 1) * 0.5) * (0.50 + rng() * 0.36);
        const tl = len * (0.52 + rng() * 0.34);
        const tx = ex + Math.cos(ta) * tl;
        const ty = ey + Math.sin(ta) * tl;
        ctx.strokeStyle = rgb(shade * 1.04, shade * 0.99, shade * 0.92, 0.98);
        ctx.lineWidth = Math.max(5.5, width * 0.72);
        ctx.beginPath();
        ctx.moveTo(ex, ey);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        // Occasional sparse clinging dried December russet/amber leaf (natural early-December Reno touch)
        if (rng() < 0.22 && ty < S * 0.76) {
          ctx.fillStyle = rng() < 0.5 ? 'rgba(232,178,108,0.98)' : 'rgba(210,146,88,0.98)';
          ctx.beginPath();
          ctx.ellipse(tx, ty, 7 + rng() * 5, 4.5 + rng() * 3, ta, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      return;
    }

    const kids = depth === 0 ? 3 : 2 + (rng() < 0.38 ? 1 : 0);
    for (let k = 0; k < kids; k++) {
      const spread = depth === 0 ? 0.62 : 0.48;
      const ka = ang + bend + (k - (kids - 1) * 0.5) * spread + (rng() - 0.5) * 0.24;
      const startT = depth === 0 ? 0.52 + k * 0.18 : 0.70 + rng() * 0.28;
      const sx = x + (ex - x) * startT;
      const sy = y + (ey - y) * startT;
      branch(sx, sy, ka, len * (0.66 + rng() * 0.16), Math.max(6.2, width * 0.68), depth + 1);
    }
  }

  // Primary crown fork rising from lower-center (aligns cleanly atop sculpted forked trunk!)
  branch(256, 480, -Math.PI * 0.5, 122, 22, 0);
  branch(256, 446, -Math.PI * 0.5 - 0.58, 114, 16, 1);
  branch(256, 446, -Math.PI * 0.5 + 0.58, 114, 16, 1);
}

// Layer 2: Feathery tiered Sierra Ponderosa Pine / Deodar Cedar (distinct drooping boughs + sky gaps, strict inner margin!)
function paintSierraPine(ctx, rng) {
  const S = 512, cx = 256;
  ctx.clearRect(0, 0, S, S);
  ctx.lineCap = 'round';

  // Central trunk stem visible through airy gaps between drooping pine boughs
  ctx.strokeStyle = 'rgba(92,68,50,0.95)';
  ctx.lineWidth = 11;
  ctx.beginPath(); ctx.moveTo(cx, 486); ctx.lineTo(cx, 48); ctx.stroke();

  // 8 separated tiered pine boughs (strictly inside [56..456] margin so ZERO straight quad border clips!)
  const tiers = 8;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1); // 0 = lower wide bough, 1 = feathery spire leader
    const y = 456 - f * 392;
    const baseVal = 176 + f * 68;
    const maxSpan = (164 * Math.pow(1 - f, 0.78) + 22);

    for (const side of [-1, 1]) {
      const span = maxSpan * (0.76 + rng() * 0.34);
      const droop = (26 + rng() * 14) * (1 - f * 0.65);
      const tipX = cx + side * span;
      const tipY = y + droop;
      // Woody bough limb
      ctx.strokeStyle = 'rgba(84,62,46,0.90)';
      ctx.lineWidth = Math.max(4, 9 * (1 - f * 0.55));
      ctx.beginPath();
      ctx.moveTo(cx, y - 4);
      ctx.quadraticCurveTo(cx + side * span * 0.55, y + droop * 0.35, tipX, tipY);
      ctx.stroke();

      // Irregular feathery pine-needle sprays radiating along each bough (clear air gaps between tiers!)
      const clusters = Math.max(3, Math.round(span / 24));
      for (let c = 0; c <= clusters; c++) {
        const u = c / Math.max(1, clusters);
        const bx = cx + side * span * u + (rng() - 0.5) * 10;
        const by = y + droop * (u * u * 0.8 + u * 0.2) + (rng() - 0.5) * 12;
        const rad = (14 + (1 - f * 0.45) * 16) * (0.7 + rng() * 0.48);
        const v = baseVal + (rng() - 0.5) * 32;
        const needles = 9;
        for (let j = 0; j < needles; j++) {
          const na = (side > 0 ? 0.12 : Math.PI - 0.12) + (j - 4) * 0.36 + (rng() - 0.5) * 0.22;
          const nl = rad * (0.85 + rng() * 0.65);
          const nv = v + (j > 4 ? 22 : -18);
          ctx.strokeStyle = rgb(nv * 0.88, nv * 1.02, nv * 0.90, 0.98);
          ctx.lineWidth = 5.4 + (1 - f) * 2.2;
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(bx + Math.cos(na) * nl, by + Math.sin(na) * nl * 0.85);
          ctx.stroke();
        }
      }
    }
  }
  // Feathery upright spire crown tip
  for (let j = 0; j < 11; j++) {
    const a = -Math.PI * 0.5 + (j - 5) * 0.22;
    const nl = 26 + rng() * 24;
    ctx.strokeStyle = rgb(212, 242, 218, 0.98);
    ctx.lineWidth = 5.5;
    ctx.beginPath(); ctx.moveTo(cx, 66); ctx.lineTo(cx + Math.cos(a) * nl, 66 + Math.sin(a) * nl); ctx.stroke();
  }
}

// Layer 3: Organic feathery Columnar Blue Spruce / Cypress & Evergreen Shrubs (jagged tufts, zero solid wedge!)
function paintSpruceCypress(ctx, rng) {
  const S = 512, cx = 256;
  ctx.clearRect(0, 0, S, S);
  ctx.lineCap = 'round';

  ctx.strokeStyle = 'rgba(82,64,48,0.92)';
  ctx.lineWidth = 9;
  ctx.beginPath(); ctx.moveTo(cx, 486); ctx.lineTo(cx, 42); ctx.stroke();

  const tiers = 11;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const y = 468 - f * 412;
    const env = Math.sin(Math.pow(1 - f, 0.72) * Math.PI * 0.86) * (1 - f * 0.14);
    const maxW = 118 * Math.max(0.10, env) + 14; // strictly inside margin -> never clips!
    const baseVal = 180 + f * 66;

    for (const side of [-1, 1]) {
      const span = maxW * (0.72 + rng() * 0.42);
      const count = Math.max(2, Math.round(span / 20));
      for (let k = 0; k <= count; k++) {
        const u = k / Math.max(1, count);
        const bx = cx + side * span * u + (rng() - 0.5) * 10;
        const by = y - (1 - u) * 12 + (rng() - 0.5) * 10;
        const sz = (12 + env * 15) * (0.72 + rng() * 0.48);
        const v = baseVal + (rng() - 0.5) * 32;
        for (let n = 0; n < 5; n++) {
          const ang = -Math.PI * 0.5 + side * (0.35 + u * 0.55) + (n - 2) * 0.34 + (rng() - 0.5) * 0.2;
          const nl = sz * (0.9 + rng() * 0.65);
          ctx.strokeStyle = rgb(v * 0.86, v * 1.00, v * 0.94, 0.98);
          ctx.lineWidth = 5.4;
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(bx + Math.cos(ang) * nl, by + Math.sin(ang) * nl);
          ctx.stroke();
        }
      }
    }
  }
}

function createFoliageArrayTexture(renderer, quality, tracker) {
  const size = quality === 'low' ? 128 : 256;
  const layers = 4;
  const cv = document.createElement('canvas');
  cv.width = size; cv.height = size;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const layerBytes = size * size * 4;
  const data = new Uint8Array(layerBytes * layers);
  const painters = [paintBroadleafSpray, paintWinterBareBranches, paintSierraPine, paintSpruceCypress];
  const seeds = [411, 412, 413, 414];

  for (let i = 0; i < layers; i++) {
    ctx.save();
    ctx.setTransform(size / 512, 0, 0, size / 512, 0, 0);
    painters[i](ctx, makeRng(seeds[i]));
    ctx.restore();
    const img = ctx.getImageData(0, 0, size, size).data;
    data.set(img, i * layerBytes);
  }

  const tex = new THREE.DataArrayTexture(data, size, size, layers);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.colorSpace = THREE.NoColorSpace; // shader decodes sRGB -> linear (safe hardware mipmaps in WebGL2!)
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  if (renderer?.capabilities) tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  tex.needsUpdate = true;

  if (tracker) {
    tracker.push({
      name: `n_foliage_array_${size}x${size}x${layers}`,
      width: size,
      height: size,
      layers,
      vramBytes: Math.round(size * size * 4 * layers * 1.3333),
    });
  }
  return tex;
}

// ============================================================================
// 2. DOME-NORMAL CANOPY CARDS, CONICAL SIERRA CONIFERS & ROOT-FLARED FORKED TRUNKS
// ============================================================================
function applyDomeNormalsAndAO(geo, centerY, radialScale, aoMin = 0.74) {
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const col = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    // Outward spherical/dome normal eliminates harsh intersecting card lighting seams!
    v.set(x * radialScale, (y - centerY) + 0.35, z * radialScale).normalize();
    nrm.setXYZ(i, v.x, v.y, v.z);
    // Subtle baked inner/bottom canopy ambient occlusion (sunlit top -> rich shaded underside)
    const topT = THREE.MathUtils.clamp((y - (centerY - 0.85)) / 1.75, 0, 1);
    const outT = THREE.MathUtils.clamp(Math.hypot(x, z) / 1.1, 0, 1);
    const ao = aoMin + (1.04 - aoMin) * (0.68 * topT + 0.32 * outT);
    col[i * 3] = ao; col[i * 3 + 1] = ao; col[i * 3 + 2] = ao;
  }
  nrm.needsUpdate = true;
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

function buildSierraCanopyGeo(kind, lowMode) {
  const cards = [];
  if (kind === 'pine') {
    // 4 (high = 8 tris) or 3 (low = 6 tris) full-margin crossing feathery conifer fins with gentle lean:
    // ZERO clipped polygon borders and ZERO protruding flat horizontal squares!
    const vCount = lowMode ? 3 : 4;
    for (let k = 0; k < vCount; k++) {
      const p = new THREE.PlaneGeometry(2.05, 1.06);
      p.rotateX((k % 2 === 0 ? 1 : -1) * 0.08);
      p.rotateY((k / vCount) * Math.PI);
      p.translate(0, 0.50, 0);
      cards.push(p);
    }
    const merged = mergeGeometries(cards, false);
    for (const c of cards) c.dispose();
    return applyDomeNormalsAndAO(merged, 0.38, 1.15, 0.74);
  }

  // Broadleaf / Winter Bare Crown: 5 quads (high = 10 tris) or 3 quads (low = 6 tris) -> +0 tris vs main!
  // Upright radiating cross-planes + tilted crown dome so BOTH leafy crowns and winter bare-branch
  // silhouettes fan organically upward from the trunk fork and read cleanly from eye level and above!
  const specs = lowMode
    ? [
        [0, 0.04, 0, 0.0, 0.08, 1.96],
        [0.08, 0.02, -0.06, 1.08, -0.10, 1.88],
        [-0.08, 0.10, 0.06, 2.12, 0.14, 1.80],
      ]
    : [
        [0, 0.04, 0, 0.0, 0.06, 1.98],
        [0.14, -0.02, 0.10, 1.04, 0.14, 1.78],
        [-0.14, -0.02, 0.10, 2.09, -0.14, 1.76],
        [0.05, 0.16, -0.12, 0.52, 0.28, 1.62],
        [-0.05, 0.18, 0.08, 1.57, -0.26, 1.60],
      ];
  for (const [ox, oy, oz, ry, rx, sc] of specs) {
    const p = new THREE.PlaneGeometry(sc, sc);
    p.rotateX(rx); p.rotateY(ry); p.translate(ox, oy, oz);
    cards.push(p);
  }
  const merged = mergeGeometries(cards, false);
  for (const c of cards) c.dispose();
  return applyDomeNormalsAndAO(merged, -0.08, 1.0, 0.74);
}

// Sculpted root-flared trunk + primary Y-forked limbs (believable at eye level!)
// High: 2-segment 5-sided flared trunk (20 tris) + 2 tapered 3-sided Y-fork limbs (12 tris) = 32 tris
// Low:  2-segment 4-sided root-flared trunk (16 tris) — only +6 tris vs main's 10-tri straight cylinder!
function buildSculptedTrunkGeo(lowMode) {
  const segs = lowMode ? 4 : 5;
  const parts = [];

  // Build custom 2-tier flared trunk (root buttress r=1.18 at y=0 -> waist r=0.60 at y=0.24 -> crown r=0.40 at y=0.94)
  const rings = [
    { y: 0.0, r: 1.18, ao: 0.74 },
    { y: 0.24, r: 0.62, ao: 0.94 },
    { y: 0.96, r: 0.40, ao: 1.02 },
  ];
  const pos = [], nrm = [], uv = [], col = [], idx = [];
  for (let r = 0; r < rings.length; r++) {
    const rg = rings[r];
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      // Subtle organic root fluting on bottom ring
      const flute = r === 0 ? 1.0 + 0.12 * Math.sin(a * segs) : 1.0;
      const cx = Math.cos(a), cz = Math.sin(a);
      pos.push(cx * rg.r * flute, rg.y, cz * rg.r * flute);
      nrm.push(cx, 0.15, cz);
      uv.push((s / segs) * 2.0, rg.y * 3.0);
      col.push(rg.ao, rg.ao, rg.ao);
    }
  }
  const stride = segs + 1;
  for (let r = 0; r < rings.length - 1; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * stride + s, b = a + 1, c = a + stride, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const trunk = new THREE.BufferGeometry();
  trunk.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  trunk.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  trunk.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  trunk.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  trunk.setIndex(idx);
  trunk.computeVertexNormals();
  parts.push(trunk);

  // On high quality, add 2 primary forked boughs angling cleanly into the canopy crown!
  if (!lowMode) {
    const forks = [
      { az: 0.4, tilt: 0.52, len: 0.54, y0: 0.78 },
      { az: 3.55, tilt: 0.48, len: 0.50, y0: 0.82 },
    ];
    for (const fk of forks) {
      const lim = new THREE.CylinderGeometry(0.14, 0.30, fk.len, 3, 1, true);
      lim.translate(0, fk.len * 0.5, 0);
      lim.rotateZ(fk.tilt);
      lim.rotateY(fk.az);
      lim.translate(0, fk.y0, 0);
      const lc = new Float32Array(lim.attributes.position.count * 3);
      lc.fill(0.92);
      lim.setAttribute('color', new THREE.BufferAttribute(lc, 3));
      parts.push(lim);
    }
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged;
}

// Smooth dome/conical far-tree geometry with vertical AO (no ugly flat-faceted look, exact same tris!)
function buildSmoothFarGeo(kind) {
  const g = kind === 'cone'
    ? new THREE.ConeGeometry(1, 1, 4, 1, true)
    : new THREE.SphereGeometry(1, 5, 2);
  if (kind === 'cone') g.translate(0, 0.5, 0);
  g.computeVertexNormals();
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = kind === 'cone' ? THREE.MathUtils.clamp(y, 0, 1) : THREE.MathUtils.clamp((y + 1) * 0.5, 0, 1);
    const ao = 0.62 + 0.38 * t;
    col[i * 3] = ao; col[i * 3 + 1] = ao; col[i * 3 + 2] = ao;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// ============================================================================
// 3. CONTINUOUS COMPLEMENTARY IGN CROSSFADE + DATA-ARRAY FOLIAGE & SHADOW MATERIALS
// ============================================================================
const GLSL_IGN = `float ignNoise(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
vec3 fSrgbToLinear(vec3 c){return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c));}`;

const GLSL_INST_DIST = `#ifdef USE_INSTANCING
float lodD=length(instanceMatrix[3].xz-uLodParams.xy);
#else
float lodD=0.;
#endif`;

function createFoliageArrayMat(foliageArray, uLodParams, tag) {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.93,
    metalness: 0.0,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFoliageTex = { value: foliageArray };
    shader.uniforms.uLodParams = uLodParams;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec4 uLodParams;\nattribute float aTreeLayer;\nvarying float vTreeLayer;\nvarying float vNearFade;\nvarying vec2 vFolUv;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>\n${GLSL_INST_DIST}\nvTreeLayer=aTreeLayer;\nvNearFade=1.-smoothstep(uLodParams.z,uLodParams.w,lodD);\nvFolUv=uv;`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform mediump sampler2DArray uFoliageTex;\nvarying float vTreeLayer;\nvarying float vNearFade;\nvarying vec2 vFolUv;\n${GLSL_IGN}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{if(vNearFade<=.004)discard;
if(vNearFade<.996&&ignNoise(gl_FragCoord.xy)>=vNearFade)discard;
float layer=clamp(floor(vTreeLayer+.5),0.,3.);
float alphaCut=(layer>.5&&layer<1.5)?.34:.40;
vec4 fTex=texture(uFoliageTex,vec3(vFolUv.x,1.-vFolUv.y,layer));
if(fTex.a<alphaCut)discard;
diffuseColor.rgb*=fSrgbToLinear(fTex.rgb);}`,
      );
  };
  mat.customProgramCacheKey = () => `realm-tree-foliage-n-v2-${tag}`;
  return mat;
}

// Matching alpha-tested depth material so bare winter branches & pine boughs cast real shadows!
function createFoliageDepthMat(foliageArray, uLodParams) {
  const mat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFoliageTex = { value: foliageArray };
    shader.uniforms.uLodParams = uLodParams;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec4 uLodParams;\nattribute float aTreeLayer;\nvarying float vTreeLayer;\nvarying float vNearFade;\nvarying vec2 vFolUv;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>\n${GLSL_INST_DIST}\nvTreeLayer=aTreeLayer;\nvNearFade=1.-smoothstep(uLodParams.z,uLodParams.w,lodD);\nvFolUv=uv;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform mediump sampler2DArray uFoliageTex;\nvarying float vTreeLayer;\nvarying float vNearFade;\nvarying vec2 vFolUv;\n${GLSL_IGN}`)
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
{if(vNearFade<=.004)discard;
if(vNearFade<.996&&ignNoise(gl_FragCoord.xy)>=vNearFade)discard;
float layer=clamp(floor(vTreeLayer+.5),0.,3.);
float alphaCut=(layer>.5&&layer<1.5)?.34:.40;
if(texture(uFoliageTex,vec3(vFolUv.x,1.-vFolUv.y,layer)).a<alphaCut)discard;}`,
      );
  };
  mat.customProgramCacheKey = () => 'realm-tree-depth-n-v2';
  return mat;
}

function createFadeTrunkMat(barkTex, uLodParams) {
  const mat = new THREE.MeshStandardMaterial({
    map: barkTex,
    vertexColors: true,
    roughness: 0.95,
    metalness: 0.0,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLodParams = uLodParams;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec4 uLodParams;\nvarying float vNearFade;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${GLSL_INST_DIST}\nvNearFade=1.-smoothstep(uLodParams.z,mix(uLodParams.z,uLodParams.w,.78),lodD);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vNearFade;\n${GLSL_IGN}`)
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
if(vNearFade<=.004)discard;
if(vNearFade<.996&&ignNoise(gl_FragCoord.xy)>=vNearFade)discard;`,
      );
  };
  mat.customProgramCacheKey = () => 'realm-tree-trunk-n-v2';
  return mat;
}

function createFarCrownMat(uLodParams) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.0,
    flatShading: false, // smooth dome lighting matches near canopy cards (zero pop!)
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLodParams = uLodParams;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec4 uLodParams;\nattribute float aForceFar;\nvarying float vNearFade;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${GLSL_INST_DIST}\nvNearFade=(1.-smoothstep(uLodParams.z,uLodParams.w,lodD))*(1.-aForceFar);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vNearFade;\n${GLSL_IGN}`)
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
if(vNearFade>=.996)discard;
if(vNearFade>.004&&ignNoise(gl_FragCoord.xy)<vNearFade)discard;`,
      );
  };
  mat.customProgramCacheKey = () => 'realm-tree-far-n-v2';
  return mat;
}

// ============================================================================
// 4. MAIN TREE BUILDER (Sierra Direction C + December Reno Winter Mix)
// ============================================================================
export function createRealmTreesEnhanced(ctx, textures, treesBuf, onTreesReady = null, extraTracker = null) {
  const { heightAt } = ctx;
  const stride = 8;
  const rawN = Math.floor(treesBuf.byteLength / stride);
  const dv = new DataView(treesBuf);

  // Quad inner lawn exclusion keeps Morrill <-> Mackay axial vista open while framing with iconic elms
  const quadArea = ctx.world.areas.find((a) => a.id === 'w354410223');
  const qf = quadArea ? analyzeFootprint(quadArea.ring, [0.21, 0.98]) : null;
  const isInsideOpenQuad = (x, z) => {
    if (!qf) return false;
    const [lx, lz] = qf.toLocal(x, z);
    return Math.abs(lx) < qf.hw - 2.6 && Math.abs(lz) < qf.hd - 3.5;
  };

  // Extra iconic Quad flanking elms (20 trees)
  const extraTrees = [];
  if (qf) {
    const walkX = Math.max(12, qf.hw - 1.4);
    const treeX = walkX + 3.4;
    const span = Math.max(30, qf.d - 18);
    for (const side of [-1, 1]) {
      for (let i = 0; i < 10; i++) {
        const lz = -qf.hd + 9 + (i / 9) * span;
        const point = clearPlantingPoint(ctx.world, shift => qf.toWorld(side * (treeX + shift), lz));
        if (!point) continue;
        const [wx, wz] = point;
        extraTrees.push([wx, wz, 13.8 + ((i * 17 + (side > 0 ? 3 : 0)) % 4) * 0.85, 4.7 + ((i * 11) % 3) * 0.45, 0]);
      }
    }
  }

  const maxN = rawN + extraTrees.length;
  const X = new Float32Array(maxN), Z = new Float32Array(maxN), Hh = new Float32Array(maxN), R = new Float32Array(maxN), Y = new Float32Array(maxN);
  const T = new Uint8Array(maxN);
  const LAYER_ID = new Uint8Array(maxN); // 0=broadleaf, 1=winter-bare, 2=sierra-pine, 3=spruce/cypress/shrub
  const IS_BARE = new Uint8Array(maxN);

  let n = 0;
  for (let i = 0; i < rawN; i++) {
    const o = i * stride;
    const x = dv.getInt16(o, true) / 10;
    const z = dv.getInt16(o + 2, true) / 10;
    if (isInsideOpenQuad(x, z)) continue;
    X[n] = x; Z[n] = z;
    Hh[n] = dv.getUint8(o + 4) * 0.25;
    R[n] = dv.getUint8(o + 5) * 0.1;
    T[n] = dv.getUint8(o + 6);
    Y[n] = heightAt(x, z);
    n++;
  }
  const extraStart = n;
  for (const [x, z, h, r, t] of extraTrees) {
    X[n] = x; Z[n] = z; Hh[n] = h; R[n] = r; T[n] = t; Y[n] = heightAt(x, z);
    n++;
  }

  // Sierra December color palettes (grounded, warm/cool Reno winter balance — never garish!)
  const lateAutumnPal = [0x9f6635, 0x8e522f, 0xb58c3e, 0x7f7136, 0xc09b4a, 0x99703c].map((h) => new THREE.Color(h));
  const hardyOlivePal = [0x506535, 0x5d703b, 0x67753e, 0x475c32].map((h) => new THREE.Color(h));
  const barePal = [0x685748, 0x5c4c3e, 0x746352, 0x524438].map((h) => new THREE.Color(h));
  const pineBroadPal = [0x2f5539, 0x375f40, 0x274931, 0x3b6344].map((h) => new THREE.Color(h));
  const spruceColPal = [0x264b3e, 0x2f564a, 0x365c52, 0x224339].map((h) => new THREE.Color(h));
  const shrubPal = [0x4c6238, 0x5b6c41, 0x3e5639, 0x6e7348].map((h) => new THREE.Color(h));

  // Per-species trunk bark tints (multiplied onto dark textures.bark -> keep bright near 1.0!)
  const barkElm = new THREE.Color(0xf2e8da);
  const barkOak = new THREE.Color(0xdeceb8);
  const barkPine = new THREE.Color(0xf7cca4);
  const barkSpruce = new THREE.Color(0xcdc2b8);

  const nearColors = new Array(n);
  const farColors = new Array(n);
  const trunkColors = new Array(n);
  const rng = makeRng(703);
  let nb = 0, nc = 0;

  for (let i = 0; i < n; i++) {
    const h = Hh[i], r = R[i], t = T[i];
    const g = groveNoise(X[i], Z[i]);
    const rv = rng();

    if (t === 1) {
      nc++;
      const columnar = (r / Math.max(1, h)) < 0.22;
      LAYER_ID[i] = columnar ? 3 : 2;
      const pal = columnar ? spruceColPal : pineBroadPal;
      const c = pal[Math.floor(rng() * pal.length)].clone().offsetHSL((rng() - 0.5) * 0.015, 0, (rng() - 0.5) * 0.045);
      nearColors[i] = c;
      // Match far luminance accurately to textured near-card average luminance (~0.76 of peak white)
      farColors[i] = c.clone().multiplyScalar(0.84);
      trunkColors[i] = (columnar ? barkSpruce : barkPine).clone().offsetHSL(0, 0, (rng() - 0.5) * 0.06);
    } else if (t === 2) {
      nb++;
      LAYER_ID[i] = 0; // rounded evergreen winter shrub cluster
      const c = shrubPal[Math.floor(rng() * shrubPal.length)].clone().offsetHSL((rng() - 0.5) * 0.02, 0, (rng() - 0.5) * 0.05);
      nearColors[i] = c;
      farColors[i] = c.clone().multiplyScalar(0.82);
      trunkColors[i] = barkOak;
    } else {
      nb++;
      // December in Reno deciduous mix (biased slightly by spatial groves & curated on the Quad!)
      let bareScore = rv * 0.65 + g * 0.35;
      if (i >= extraStart) {
        // Curated Quad flanking elms: crisp alternating December bare elms + warm burnished-amber/olive elms
        const qIdx = i - extraStart;
        bareScore = (qIdx % 2 === 0) ? 0.15 : 0.75;
      }
      if (bareScore < 0.42 && h >= 5.5) {
        // Bare winter deciduous tree (American elm, ash, cottonwood, sycamore)
        IS_BARE[i] = 1;
        LAYER_ID[i] = 1;
        const c = barePal[Math.floor(rng() * barePal.length)].clone().offsetHSL(0, 0, (rng() - 0.5) * 0.04);
        nearColors[i] = c;
        // Soft muted winter-twig haze tone for far LOD so it transitions cleanly into bare branches!
        farColors[i] = c.clone().multiplyScalar(0.74);
        trunkColors[i] = barkElm.clone().offsetHSL(0, 0, (rng() - 0.5) * 0.06);
      } else if (bareScore < 0.78) {
        // Late-December russet / burnished copper / ochre-gold deciduous
        LAYER_ID[i] = 0;
        const c = lateAutumnPal[Math.floor(rng() * lateAutumnPal.length)].clone().offsetHSL((rng() - 0.5) * 0.015, 0, (rng() - 0.5) * 0.05);
        nearColors[i] = c;
        farColors[i] = c.clone().multiplyScalar(0.82);
        trunkColors[i] = barkOak.clone().offsetHSL(0, 0, (rng() - 0.5) * 0.06);
      } else {
        // Hardy winter olive-green oak / sheltered deciduous
        LAYER_ID[i] = 0;
        const c = hardyOlivePal[Math.floor(rng() * hardyOlivePal.length)].clone().offsetHSL((rng() - 0.5) * 0.015, 0, (rng() - 0.5) * 0.05);
        nearColors[i] = c;
        farColors[i] = c.clone().multiplyScalar(0.82);
        trunkColors[i] = barkOak.clone().offsetHSL(0, 0, (rng() - 0.5) * 0.06);
      }
    }
  }

  // Stamp real canopy drip-line ground shade & trunk-collar humus directly onto terrain canvases!
  if (typeof onTreesReady === 'function') {
    onTreesReady({ n, X, Z, Hh, R, T, IS_BARE });
  }

  const foliageArray = createFoliageArrayTexture(ctx.renderer, ctx.quality, extraTracker);
  const geoLeafHigh = buildSierraCanopyGeo('leaf', false);
  const geoLeafLow = buildSierraCanopyGeo('leaf', true);
  const geoPineHigh = buildSierraCanopyGeo('pine', false);
  const geoPineLow = buildSierraCanopyGeo('pine', true);
  const trunkHigh = buildSculptedTrunkGeo(false);
  const trunkLow = buildSculptedTrunkGeo(true);
  const farLeafGeo = buildSmoothFarGeo('leaf');
  const farConeGeo = buildSmoothFarGeo('cone');

  let quality = ctx.quality || 'high';
  let nearCap = TREE_NEAR_CAP[quality] || TREE_NEAR_CAP.medium;
  let nearR = TREE_NEAR_R[quality] || TREE_NEAR_R.medium;
  const isLow = quality === 'low';

  const uLodParams = { value: new THREE.Vector4(0, 0, Math.max(60, nearR - TREE_FADE_BAND), nearR) };

  const leafMat = createFoliageArrayMat(foliageArray, uLodParams, 'leaf');
  const pineMat = createFoliageArrayMat(foliageArray, uLodParams, 'pine');
  const depthMat = createFoliageDepthMat(foliageArray, uLodParams);
  const trunkMat = createFadeTrunkMat(textures.bark, uLodParams);
  const farMat = createFarCrownMat(uLodParams);

  const attachFloat = (geo, maxCount, attrName) => {
    const arr = new Float32Array(Math.max(1, maxCount));
    const attr = new THREE.InstancedBufferAttribute(arr, 1);
    attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(attrName, attr);
    return attr;
  };

  const maxLeafNear = Math.min(nb, TREE_CAP_MAX);
  const maxConeNear = Math.min(nc, TREE_CAP_MAX);
  const maxTrunkNear = Math.min(n, TREE_CAP_MAX * 2);

  // Per-geometry instanced layer / forceFar buffers (reused across quality switches!)
  const layerLeafHigh = attachFloat(geoLeafHigh, maxLeafNear, 'aTreeLayer');
  const layerLeafLow = attachFloat(geoLeafLow, maxLeafNear, 'aTreeLayer');
  const layerPineHigh = attachFloat(geoPineHigh, maxConeNear, 'aTreeLayer');
  const layerPineLow = attachFloat(geoPineLow, maxConeNear, 'aTreeLayer');
  const forceFarLeaf = attachFloat(farLeafGeo, nb, 'aForceFar');
  const forceFarCone = attachFloat(farConeGeo, nc, 'aForceFar');

  const mk = (geo, mat, count, shadow, useColor = true, customDepth = null) => {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.castShadow = shadow;
    m.receiveShadow = true;
    m.count = 0;
    m.frustumCulled = false;
    if (customDepth) m.customDepthMaterial = customDepth;
    if (useColor) m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, count) * 3), 3);
    ctx.scene.add(m);
    return m;
  };

  const nearLeaf = mk(isLow ? geoLeafLow : geoLeafHigh, leafMat, maxLeafNear, true, true, depthMat);
  const nearCone = mk(isLow ? geoPineLow : geoPineHigh, pineMat, maxConeNear, true, true, depthMat);
  const nearTrunk = mk(isLow ? trunkLow : trunkHigh, trunkMat, maxTrunkNear, true, true, null);
  const farLeaf = mk(farLeafGeo, farMat, nb, false, true, null);
  const farCone = mk(farConeGeo, farMat, nc, false, true, null);
  nearLeaf.name = 'realm-trees-near';
  farLeaf.name = 'realm-trees-far';

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  function place(mesh, k, i, kind, extraVal, attr) {
    const h = Hh[i], r = R[i], t = T[i], bare = IS_BARE[i];
    q.setFromAxisAngle(up, (i * 2.399) % 6.283);

    if (kind === 'leaf-near') {
      const crownH = t === 2 ? h * 0.92 : Math.min(h * 0.64, Math.max(r * 1.55, h * 0.44));
      const bScale = bare ? 0.96 : 1.05;
      sc.set(r * bScale, crownH * 0.56, r * bScale);
      ps.set(X[i], Y[i] + h - crownH * 0.50, Z[i]);
      attr.setX(k, LAYER_ID[i]);
      mesh.setColorAt(k, nearColors[i]);
    } else if (kind === 'leaf-far') {
      // Matched exact silhouette scale & centroid to leaf-near!
      const crownH = t === 2 ? h * 0.92 : Math.min(h * 0.64, Math.max(r * 1.55, h * 0.44));
      const bScale = bare ? 0.86 : 1.02;
      sc.set(r * bScale, crownH * 0.52, r * bScale);
      ps.set(X[i], Y[i] + h - crownH * 0.50, Z[i]);
      attr.setX(k, extraVal);
      mesh.setColorAt(k, farColors[i]);
    } else if (kind === 'cone-near') {
      const columnar = LAYER_ID[i] === 3;
      const pr = columnar ? Math.max(r * 1.42, h * 0.16) : Math.max(r * 1.52, h * 0.24);
      sc.set(pr, h * 0.92, pr);
      ps.set(X[i], Y[i] + h * 0.10, Z[i]);
      attr.setX(k, LAYER_ID[i]);
      mesh.setColorAt(k, nearColors[i]);
    } else if (kind === 'cone-far') {
      // Matched exact radius & height to cone-near (eliminates 38% radius pop!)
      const columnar = LAYER_ID[i] === 3;
      const pr = columnar ? Math.max(r * 1.24, h * 0.14) : Math.max(r * 1.38, h * 0.21);
      sc.set(pr, h * 0.90, pr);
      ps.set(X[i], Y[i] + h * 0.10, Z[i]);
      attr.setX(k, extraVal);
      mesh.setColorAt(k, farColors[i]);
    } else {
      // Root-flared sculpted trunk reaching cleanly into canopy heart (eliminates floating crowns!)
      const th = t === 1 ? h * 0.38 : (bare ? h * 0.72 : h * 0.68);
      const tr = Math.max(0.15, Math.min(0.50, h * 0.030));
      sc.set(tr, th, tr);
      ps.set(X[i], Y[i] - 0.20, Z[i]);
      mesh.setColorAt(k, trunkColors[i]);
    }

    m4.compose(ps, q, sc);
    mesh.setMatrixAt(k, m4);
  }

  let lastX = 1e9, lastZ = 1e9;
  function update(px, pz, force = false) {
    // Always stream live LOD focus to GPU so crossfade is 100% continuous every frame!
    const rOut = nearR;
    const rIn = Math.max(60, nearR - TREE_FADE_BAND);
    uLodParams.value.set(px, pz, rIn, rOut);

    // Spatial rebucket hysteresis (< TREE_REBUCKET_PAD so any tree in [rIn, rOut] is always in both buffers!)
    if (!force && Math.hypot(px - lastX, pz - lastZ) < TREE_REBUCKET_DIST) return;
    lastX = px; lastZ = pz;

    let kl = 0, kc = 0, kt = 0, fl = 0, fc = 0;
    const rNearKeep = rOut + TREE_REBUCKET_PAD;
    const rFarKeep = Math.max(0, rIn - TREE_REBUCKET_PAD);
    const rNearKeep2 = rNearKeep * rNearKeep;
    const rFarKeep2 = rFarKeep * rFarKeep;

    const lowNow = quality === 'low';
    const curLeafLayer = lowNow ? layerLeafLow : layerLeafHigh;
    const curPineLayer = lowNow ? layerPineLow : layerPineHigh;

    const capL = Math.min(nearCap, nearLeaf.instanceMatrix.count);
    const capC = Math.min(nearCap, nearCone.instanceMatrix.count);
    const capT = Math.min(nearCap * 2, nearTrunk.instanceMatrix.count);

    for (let i = 0; i < n; i++) {
      const dx = X[i] - px, dz = Z[i] - pz;
      const d2 = dx * dx + dz * dz;
      const wantNear = d2 < rNearKeep2;
      const wantFar = d2 >= rFarKeep2;

      if (T[i] === 1) {
        let inNear = false;
        if (wantNear && kc < capC) {
          place(nearCone, kc++, i, 'cone-near', 0, curPineLayer);
          if (kt < capT) place(nearTrunk, kt++, i, 'trunk', 0, null);
          inNear = true;
        }
        if (wantFar || !inNear) {
          place(farCone, fc++, i, 'cone-far', inNear ? 0.0 : 1.0, forceFarCone);
        }
      } else {
        let inNear = false;
        if (wantNear && kl < capL) {
          place(nearLeaf, kl++, i, 'leaf-near', 0, curLeafLayer);
          if (T[i] !== 2 && kt < capT) place(nearTrunk, kt++, i, 'trunk', 0, null);
          inNear = true;
        }
        if (wantFar || !inNear) {
          place(farLeaf, fl++, i, 'leaf-far', inNear ? 0.0 : 1.0, forceFarLeaf);
        }
      }
    }

    for (const [m, c, attr] of [
      [nearLeaf, kl, curLeafLayer],
      [nearCone, kc, curPineLayer],
      [nearTrunk, kt, null],
      [farLeaf, fl, forceFarLeaf],
      [farCone, fc, forceFarCone],
    ]) {
      m.count = c;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      if (attr) attr.needsUpdate = true;
    }
  }

  const onQuality = (e) => {
    const qn = e?.detail?.quality ?? ctx.quality;
    quality = qn;
    nearCap = TREE_NEAR_CAP[qn] || TREE_NEAR_CAP.medium;
    nearR = TREE_NEAR_R[qn] || TREE_NEAR_R.medium;
    uLodParams.value.z = Math.max(60, nearR - TREE_FADE_BAND);
    uLodParams.value.w = nearR;
    nearLeaf.geometry = qn === 'low' ? geoLeafLow : geoLeafHigh;
    nearCone.geometry = qn === 'low' ? geoPineLow : geoPineHigh;
    nearTrunk.geometry = qn === 'low' ? trunkLow : trunkHigh;
    if (lastX < 1e8) update(lastX, lastZ, true);
  };
  ctx.events?.addEventListener?.('quality', onQuality);

  return {
    update,
    dispose() {
      ctx.events?.removeEventListener?.('quality', onQuality);
      for (const m of [nearLeaf, nearCone, nearTrunk, farLeaf, farCone]) {
        ctx.scene.remove(m);
        m.dispose();
      }
      geoLeafHigh.dispose(); geoLeafLow.dispose(); geoPineHigh.dispose(); geoPineLow.dispose();
      trunkHigh.dispose(); trunkLow.dispose(); farLeafGeo.dispose(); farConeGeo.dispose();
      leafMat.dispose(); pineMat.dispose(); depthMat.dispose(); trunkMat.dispose(); farMat.dispose();
      foliageArray.dispose();
    },
    count: n,
    meshes: [nearLeaf, nearCone, nearTrunk, farLeaf, farCone],
    positions: { X: X.subarray(0, n), Z: Z.subarray(0, n), Hh: Hh.subarray(0, n), R: R.subarray(0, n), T: T.subarray(0, n) },
    get nearCap() { return nearCap; },
    get nearR() { return nearR; },
  };
}
