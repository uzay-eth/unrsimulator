// Realistic 3-LOD Reno trees (American elm, cottonwood, autumn maple/oak, Ponderosa pine/spruce,
// campus shrubs) from exact lidar trees.bin positions/heights, with proportional branching trunks,
// photographed CC0 leaf cluster cards (zero aspect-ratio stretching!), bent outward crown normals,
// wind sway + matching customDepthMaterial dappled shadows, LOD2 impostor atlas, and near grass tufts.
import * as THREE from 'three';
import { inside } from '../../world/roads.js';
import { createSpotBlocker, spotCandidates } from '../../world/spotgrid.js';
import { getGroundMaterial, enqueueTieredTexture } from './materials.js';
import { stampTreeDripAO } from './terrain.js';

const LOD0_R = { high: 68, medium: 48, low: 32 };
const LOD1_R = { high: 210, medium: 165, low: 115 };
const LOD0_CAP = { high: 260, medium: 150, low: 65 };
const LOD1_CAP = { high: 1150, medium: 700, low: 320 };
const GRASS_R = { high: 36, medium: 24, low: 0 };

function makeRng(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

function hash1(i) {
  let h = Math.imul(i | 0, 374761393);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

// Tapered cylindrical branch segment in real proportional metres (canonical height = 10 m)
// UVs match T1's 1 UV = 1 m bark PBR convention, scaled slightly denser so bark stays crisp at 3 m!
function pushBranchSegment(out, p0, p1, r0, r1, radialSegs = 8, vOffset = 0, fluteAmp = 0) {
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) return;
  const tx = dx / len, ty = dy / len, tz = dz / len;
  const ref = Math.abs(ty) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let ux = ty * ref[2] - tz * ref[1];
  let uy = tz * ref[0] - tx * ref[2];
  let uz = tx * ref[1] - ty * ref[0];
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul; uy /= ul; uz /= ul;
  const vx = ty * uz - tz * uy, vy = tz * ux - tx * uz, vz = tx * uy - ty * ux;

  const base = out.pos.length / 3;
  const circ = Math.max(0.90, Math.PI * (r0 + r1) * 1.55);

  for (let ring = 0; ring <= 1; ring++) {
    const p = ring === 0 ? p0 : p1;
    const rBase = ring === 0 ? r0 : r1;
    const vCoord = (vOffset + (ring === 0 ? 0 : len)) * 1.85;
    for (let s = 0; s <= radialSegs; s++) {
      const a = (s / radialSegs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      // Organic root-buttress fluting at trunk base (ring 0)
      const flute = (ring === 0 && fluteAmp > 0) ? (1 + fluteAmp * Math.cos(a * 5 + 0.6)) : 1;
      const r = rBase * flute;
      const nx = ux * ca + vx * sa;
      const ny = uy * ca + vy * sa;
      const nz = uz * ca + vz * sa;
      out.pos.push(p[0] + nx * r, p[1] + ny * r, p[2] + nz * r);
      out.nrm.push(nx, ny, nz);
      out.uv.push((s / radialSegs) * circ, vCoord);
    }
  }
  const stride = radialSegs + 1;
  for (let s = 0; s < radialSegs; s++) {
    const a = base + s, b = a + 1, c = a + stride, d = c + 1;
    out.idx.push(a, c, b, b, c, d);
  }
}

function finalizeGeo(out, hasColor = false) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(out.nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2));
  if (hasColor && out.col) g.setAttribute('color', new THREE.Float32BufferAttribute(out.col, 3));
  g.setIndex(out.idx);
  g.computeBoundingSphere();
  return g;
}

// Build a PROPORTIONAL real-scale tree skeleton (canonical height = 10.0 m; crown radius ~4.2 m
// deciduous, ~2.25 m conifer, ~4.4 m shrub) with crisp fluted trunks and natural branch tiers!
function buildTreeSkeleton(kind, detail = 'lod0', seed = 17) {
  const rng = makeRng(seed);
  const out = { pos: [], nrm: [], uv: [], idx: [] };
  const tips = [];

  if (kind === 'conifer') {
    // Ponderosa Pine / Blue Spruce: canonical height = 10.0 m, slender seamless trunk & full tiered pine boughs!
    const segs = detail === 'lod0' ? 10 : 5;
    pushBranchSegment(out, [0, -0.35, 0], [0, 1.0, 0], 0.22, 0.16, segs, 0, detail === 'lod0' ? 0.12 : 0);
    pushBranchSegment(out, [0, 1.0, 0], [0, 4.9, 0], 0.16, 0.105, segs, 1.35);
    pushBranchSegment(out, [0, 4.9, 0], [0, 9.6, 0], 0.105, 0.024, detail === 'lod0' ? 6 : 5, 5.25);

    const tiers = detail === 'lod0' ? 8 : 4;
    for (let t = 0; t < tiers; t++) {
      const tf = t / Math.max(1, tiers - 1);
      // Lush spaced whorl tiers tapering gracefully to a natural pine/spruce crown
      const y = 1.85 + tf * 7.25;
      const rad = (1.0 - Math.pow(tf, 0.95) * 0.80) * 2.45;
      const nB = detail === 'lod0' ? (t < 4 ? 5 : 4) : 3;
      for (let k = 0; k < nB; k++) {
        const a = (k / nB) * Math.PI * 2 + t * 1.28 + (rng() - 0.5) * 0.24;
        const bLen = rad * (0.48 + rng() * 0.12);
        const p1 = [Math.cos(a) * bLen, y - 0.16 * (1 - tf * 0.6), Math.sin(a) * bLen];
        if (detail === 'lod0' && t >= 1 && t < 6) {
          // Slim naturally drooping wood boughs tucked cleanly inside needle foliage
          pushBranchSegment(out, [0, y, 0], p1, 0.030 * (1 - tf * 0.50), 0.010, 4, 0);
        }
        tips.push([Math.cos(a) * rad * 0.68, y - 0.12 * (1 - tf * 0.55), Math.sin(a) * rad * 0.68, (2.15 - tf * 0.78), tf]);
      }
    }
    tips.push([0, 9.45, 0, 1.35, 1.0]);
    return { geo: finalizeGeo(out), tips };
  }

  if (kind === 'shrub') {
    // Multi-stemmed woody shrub (canonical height = 10.0 m scaled down to 2-4 m)
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + rng() * 0.5;
      const p1 = [Math.cos(a) * 1.9, 4.6 + rng() * 1.2, Math.sin(a) * 1.9];
      pushBranchSegment(out, [Math.cos(a) * 0.25, -0.3, Math.sin(a) * 0.25], p1, 0.18, 0.08, 5, 0);
      tips.push([p1[0] * 1.35, p1[1] + 0.9, p1[2] * 1.35, 3.2, 0.5]);
    }
    tips.push([0, 6.4, 0, 3.6, 0.8]);
    return { geo: finalizeGeo(out), tips };
  }

  // Broadleaf deciduous: distinct silhouettes — 'elm' (vase-shaped), 'oak' (broad rounded spreading), 'maple' (medium dome)
  const isElm = kind === 'elm';
  const isOak = kind === 'oak';
  const forkY = isElm ? 3.85 : isOak ? 2.65 : 3.05;
  const leanX = (rng() - 0.5) * (isOak ? 0.48 : 0.34), leanZ = (rng() - 0.5) * (isOak ? 0.48 : 0.34);
  const segs = detail === 'lod0' ? 10 : 5;
  // Natural fluted root buttress flare + gracefully tapered seamless cylindrical trunk
  pushBranchSegment(out, [0, -0.4, 0], [leanX * 0.32, 0.95, leanZ * 0.32], isOak ? 0.46 : 0.42, isOak ? 0.32 : 0.29, segs, 0, detail === 'lod0' ? 0.14 : 0);
  pushBranchSegment(out, [leanX * 0.32, 0.95, leanZ * 0.32], [leanX, forkY, leanZ], isOak ? 0.32 : 0.29, isOak ? 0.25 : 0.22, segs, 1.35);

  const nPrimary = detail === 'lod0' ? (isElm ? 5 : isOak ? 6 : 4) : 3;
  for (let b = 0; b < nPrimary; b++) {
    const a = (b / nPrimary) * Math.PI * 2 + rng() * 0.48;
    const spread = (isElm ? 2.95 : isOak ? 3.75 : 3.35) + rng() * 0.70;
    const topY = (isElm ? 7.55 : isOak ? 6.25 : 6.85) + rng() * 1.05;
    const mid = [
      leanX + Math.cos(a) * spread * 0.52,
      forkY + (topY - forkY) * 0.50,
      leanZ + Math.sin(a) * spread * 0.52,
    ];
    const end = [
      leanX + Math.cos(a) * spread,
      topY,
      leanZ + Math.sin(a) * spread,
    ];
    pushBranchSegment(out, [leanX, forkY - 0.15, leanZ], mid, 0.165, 0.105, detail === 'lod0' ? 6 : 4, 3.8);
    if (detail === 'lod0') {
      pushBranchSegment(out, mid, end, 0.105, 0.048, 5, 5.5);
      // Secondary outward-arching & upper crown sub-limbs (visible dark boughs weaving inside foliage!)
      for (const s of [-1, 1]) {
        const sa = a + s * (0.50 + rng() * 0.26);
        const subEnd = [
          mid[0] + Math.cos(sa) * (1.85 + rng() * 0.70),
          mid[1] + 1.45 + rng() * 1.05,
          mid[2] + Math.sin(sa) * (1.85 + rng() * 0.70),
        ];
        pushBranchSegment(out, mid, subEnd, 0.080, 0.032, 4, 5.6);
        tips.push([subEnd[0], subEnd[1], subEnd[2], 1.95, 0.72]);
      }
      // Fine forked terminal twiglet extending out of each primary end
      const tipEnd = [end[0] + Math.cos(a + 0.3) * 0.95, end[1] + 0.95, end[2] + Math.sin(a + 0.3) * 0.95];
      pushBranchSegment(out, end, tipEnd, 0.048, 0.022, 4, 7.2);
      tips.push([tipEnd[0], tipEnd[1], tipEnd[2], 1.85, 0.88]);
    }
    tips.push([end[0], end[1] + 0.28, end[2], 2.05, 0.65]);
  }
  // Upper crown leader bough + forked crown apex
  const leaderMid = [leanX * 0.55, 6.4, leanZ * 0.55];
  const leaderEnd = [leanX * 0.35, 8.5, leanZ * 0.35];
  pushBranchSegment(out, [leanX, forkY, leanZ], leaderMid, 0.155, 0.095, 5, 3.8);
  pushBranchSegment(out, leaderMid, leaderEnd, 0.095, 0.042, 4, 6.2);
  tips.push([leaderEnd[0], leaderEnd[1] + 0.25, leaderEnd[2], 2.15, 0.95]);
  if (detail === 'lod0') {
    for (let k = 0; k < 2; k++) {
      const ka = k * Math.PI + rng() * 1.2;
      const kp = [leaderMid[0] + Math.cos(ka) * 1.65, 8.0 + rng() * 0.7, leaderMid[2] + Math.sin(ka) * 1.65];
      pushBranchSegment(out, leaderMid, kp, 0.075, 0.028, 4, 6.3);
      tips.push([kp[0], kp[1], kp[2], 1.90, 0.90]);
    }
  }

  return { geo: finalizeGeo(out), tips };
}

// Build volumetric 3D-cupped botanical leaf clusters (kills flat-card look!):
// Each broadleaf lobe uses smaller multi-angle offset sprigs + dramatic core-to-tip shading
// + per-cluster warm/cool RGB color variation; conifers build distinct spaced branch tiers!
function buildCrownCards(kind, tips, detail = 'lod0', seed = 41) {
  const rng = makeRng(seed);
  const out = { pos: [], nrm: [], uv: [], col: [], idx: [] };

  const crownCenterY = kind === 'conifer' ? 5.2 : kind === 'shrub' ? 4.8 : 6.7;
  const crownRad = kind === 'conifer' ? 2.3 : kind === 'shrub' ? 4.2 : 4.3;

  // Build volumetric cluster centers [cx, cy, cz, sz, tierFrac]
  const cards = [];
  for (const [tx, ty, tz, szBase, tf = 0.6] of tips) {
    if (kind === 'conifer') {
      // Conifer whorl bough pads (slightly flattened horizontal-drooping tiers with gaps between whorls!)
      const sz = (detail === 'lod0' ? 1.05 : 1.55) * szBase * (0.88 + rng() * 0.24);
      cards.push([tx, ty, tz, sz, tf]);
    } else if (kind === 'shrub') {
      cards.push([tx, ty, tz, (detail === 'lod0' ? 0.96 : 1.40) * szBase, tf]);
    } else {
      // Broadleaf: 2-3 smaller overlapping sub-sprigs clustered organically around each branch tip!
      const nSub = detail === 'lod0' ? 2 : 1;
      for (let c = 0; c < nSub; c++) {
        const a = rng() * Math.PI * 2;
        const d = c === 0 ? 0.22 : (0.58 + rng() * 0.68);
        const px = tx + Math.cos(a) * d;
        const py = ty + (c === 0 ? 0.12 : (rng() - 0.35) * 0.82);
        const pz = tz + Math.sin(a) * d;
        const sz = (detail === 'lod0' ? 0.92 : 1.48) * szBase * (0.82 + rng() * 0.32);
        cards.push([px, py, pz, sz, tf]);
      }
    }
  }

  // Sculptural outer canopy lobes for organic irregular silhouette
  const extraCount = detail === 'lod0'
    ? (kind === 'conifer' ? 14 : kind === 'shrub' ? 5 : 16)
    : (kind === 'conifer' ? 5 : kind === 'shrub' ? 2 : 5);

  for (let k = 0; k < extraCount; k++) {
    const phi = k * 2.39996 + rng() * 0.35;
    if (kind === 'conifer') {
      const tf = (k + 0.4) / extraCount;
      const y = 2.0 + tf * 7.3;
      const r = (1.0 - Math.pow(tf, 0.90) * 0.84) * (1.25 + rng() * 0.75);
      cards.push([Math.cos(phi) * r, y, Math.sin(phi) * r, (detail === 'lod0' ? 1.68 : 2.35) * (1 - tf * 0.48), tf]);
    } else if (kind === 'shrub') {
      const y = 2.4 + rng() * 5.0;
      const r = 1.6 + rng() * 2.0;
      cards.push([Math.cos(phi) * r, y, Math.sin(phi) * r, detail === 'lod0' ? 2.9 : 4.2, 0.5]);
    } else {
      const cosT = -0.30 + rng() * 1.25;
      const sinT = Math.sqrt(Math.max(0.06, 1 - Math.min(1, cosT * cosT)));
      const r = 2.45 + rng() * 1.45;
      const px = Math.cos(phi) * sinT * r;
      const py = crownCenterY + cosT * 2.55;
      const pz = Math.sin(phi) * sinT * r;
      cards.push([px, py, pz, detail === 'lod0' ? (1.78 + rng() * 0.62) : (2.95 + rng() * 0.75), Math.max(0, Math.min(1, (py - 3.5) / 5.5))]);
    }
  }

  const vTmp = new THREE.Vector3();
  const qRot = new THREE.Quaternion();
  const eul = new THREE.Euler();

  for (const [cx, cy, cz, sz, tf] of cards) {
    const yaw0 = rng() * Math.PI * 2;
    const ox = cx, oy = (cy - crownCenterY) * 1.25, oz = cz;
    const ol = Math.hypot(ox, oy, oz) || 1;
    const snx = (ox / ol) * 0.78;
    const sny = (oy / ol) * 0.78 + 0.28;
    const snz = (oz / ol) * 0.78;
    const snl = Math.hypot(snx, sny, snz) || 1;
    const bn = [snx / snl, sny / snl, snz / snl];

    // Deep core-to-sunlit-tip volumetric shading + per-cluster warm/cool foliage variation!
    const radialDist = Math.min(1, Math.hypot(cx, (cy - crownCenterY) * 0.9, cz) / crownRad);
    const heightLight = Math.max(0, Math.min(1, (cy - 1.8) / 7.8));
    const coreShade = kind === 'conifer'
      ? (0.54 + 0.32 * radialDist + 0.26 * heightLight)
      : (0.44 + 0.40 * radialDist + 0.30 * heightLight);
    const clJitter = (rng() - 0.5) * 0.22;
    const warmShift = (rng() - 0.5) * 0.14;
    // Outer sunlit clusters read warmer/brighter; deep interior clusters read cooler/darker!
    const rMul = Math.max(0.32, Math.min(1.18, coreShade + clJitter + warmShift + radialDist * 0.05));
    const gMul = Math.max(0.36, Math.min(1.16, coreShade + clJitter + 0.02));
    const bMul = Math.max(0.30, Math.min(1.12, coreShade + clJitter - warmShift * 0.7 - radialDist * 0.04));

    // Broadleaf LOD0: 3 gently pitched/offset trefoil cards (volumetric 3D puff, zero visible flat cross!)
    // Conifers: 2 tier-pitched bough fans (horizontal shelf + sloped outer skirt)
    const planes = (detail === 'lod0' && kind !== 'conifer' && kind !== 'shrub') ? 3 : 2;
    for (let p = 0; p < planes; p++) {
      const yaw = yaw0 + (p / planes) * Math.PI + (rng() - 0.5) * 0.42;
      const pitch = kind === 'conifer'
        ? (p === 0 ? (0.82 + (1 - tf) * 0.34 + (rng() - 0.5) * 0.18) : (0.28 + rng() * 0.32))
        : (0.25 + (rng() - 0.5) * 1.15);
      const roll = (rng() - 0.5) * 0.85;
      eul.set(pitch, yaw, roll, 'YXZ');
      qRot.setFromEuler(eul);

      // Slight per-card 3D displacement breaks up intersecting X-plane lines!
      const offR = planes === 3 ? sz * 0.14 : 0;
      const oxP = Math.cos(yaw) * offR;
      const oyP = (p - 1) * offR * 0.55;
      const ozP = Math.sin(yaw) * offR;

      const hw = sz * 0.54, hh = sz * (kind === 'conifer' ? 0.50 : 0.54);
      const corners = [
        [-hw, -hh, 0, 0, 0],
        [hw, -hh, 0, 1, 0],
        [-hw, hh, 0, 0, 1],
        [hw, hh, 0, 1, 1],
      ];
      const base = out.pos.length / 3;
      for (const [lx, ly, lz, u, v] of corners) {
        vTmp.set(lx, ly, lz).applyQuaternion(qRot);
        out.pos.push(cx + oxP + vTmp.x, cy + oyP + vTmp.y, cz + ozP + vTmp.z);
        out.nrm.push(bn[0], bn[1], bn[2]);
        out.uv.push(u, v);
        // Subtle vertical gradient within each sprig (darker stem base, brighter outer tips)
        const vGrad = 0.86 + v * 0.22;
        out.col.push(
          Math.min(1.18, rMul * vGrad),
          Math.min(1.16, gMul * vGrad),
          Math.min(1.12, bMul * vGrad)
        );
      }
      out.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  }
  return finalizeGeo(out, true);
}

// LOD2 Far Impostor crossed double-quad (4 tris per tree, sampling 4-slot impostor-atlas.webp)
function buildImpostorGeo() {
  const pos = [], nrm = [], uv = [], idx = [];
  for (let p = 0; p < 2; p++) {
    const a = p * (Math.PI * 0.5);
    const ca = Math.cos(a), sa = Math.sin(a);
    const base = pos.length / 3;
    pos.push(-ca, 0, -sa, ca, 0, sa, -ca, 1, -sa, ca, 1, sa);
    for (let k = 0; k < 4; k++) nrm.push(0, 0.85, 0.52);
    uv.push(0, 0, 1, 0, 0, 1, 1, 1);
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

// Near-camera crossed 3-card arched grass tuft geometry
function buildGrassTuftGeo() {
  const pos = [], nrm = [], uv = [], idx = [];
  for (let p = 0; p < 3; p++) {
    const a = (p / 3) * Math.PI;
    const ca = Math.cos(a), sa = Math.sin(a);
    const base = pos.length / 3;
    const hw = 0.52, h = 1.0;
    pos.push(-ca * hw, 0, -sa * hw, ca * hw, 0, sa * hw, -ca * hw * 1.12, h, -sa * hw * 1.12, ca * hw * 1.12, h, sa * hw * 1.12);
    for (let k = 0; k < 4; k++) nrm.push(0, 1, 0);
    uv.push(0, 0, 1, 0, 0, 1, 1, 1);
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

// Wind-animated alpha-tested foliage MeshStandardMaterial + synchronized customDepthMaterial
// Uses bent spherical outward crown normals AND forces diffuseColor.a = 1.0 after alphaTest
// so opaque_fragment never writes semi-alpha holes into the WebGL framebuffer / JPEG export!
function createFoliageMaterial(uWindTime, uWindAmp, key, useVertexColors = true, heightNorm = 10.0, alphaCut = 0.44) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.0,
    alphaTest: alphaCut,
    side: THREE.DoubleSide,
    vertexColors: useVertexColors,
  });

  const windVertexPatch = (shader, isDepth = false) => {
    shader.uniforms.uWindTime = uWindTime;
    shader.uniforms.uWindAmp = uWindAmp;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uWindTime;
uniform float uWindAmp;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
{
  vec3 instPos = vec3(0.0);
  #ifdef USE_INSTANCING
    instPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  #endif
  float phase = instPos.x * 0.17 + instPos.z * 0.13;
  float hFac = clamp(position.y / ${heightNorm.toFixed(1)}, 0.0, 1.0);
  float ampScale = ${heightNorm.toFixed(1)} * 0.018;
  float gust = sin(uWindTime * 1.15 + phase) * 0.65 + sin(uWindTime * 2.35 + phase * 1.7 + position.x * 0.6) * 0.35;
  float flutter = sin(uWindTime * 4.2 + phase * 2.9 + position.z * 1.3 + position.y * 0.9) * 0.25;
  transformed.x += (gust + flutter * 0.35) * ampScale * hFac * uWindAmp;
  transformed.z += cos(uWindTime * 0.95 + phase) * ampScale * 0.7 * hFac * uWindAmp;
}`
      );
    if (!isDepth) {
      // 1) Force diffuseColor.a = 1.0 after alphaTest so opaque_fragment writes opaque alpha=1.0
      // 2) Lock bent spherical outward normals against DoubleSide flip AND prevent dot(N,V) <= 0
      //    (which otherwise triggers Fresnel F->1.0 pure-white grazing specular blowouts on backlit crowns!)
      // 3) Suppress matte leaf-card specular and add subtle warm foliage bounce fill
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <alphatest_fragment>',
          `#include <alphatest_fragment>
diffuseColor.a = 1.0;`
        )
        .replace(
          '#include <normal_fragment_begin>',
          `#include <normal_fragment_begin>
normal = normalize( vNormal );
{
  vec3 _fView = normalize( vViewPosition );
  float _ndv = dot( normal, _fView );
  if ( _ndv < 0.18 ) normal = normalize( normal + _fView * ( 0.18 - _ndv ) );
}`
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
reflectedLight.directSpecular *= 0.04;
reflectedLight.indirectSpecular *= 0.08;
reflectedLight.indirectDiffuse += diffuseColor.rgb * 0.18;`
        );
    }
  };

  mat.onBeforeCompile = (shader) => windVertexPatch(shader, false);
  mat.customProgramCacheKey = () => 'real-foliage-' + key;

  const depthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    alphaTest: Math.min(0.56, alphaCut + 0.04),
    side: THREE.DoubleSide,
  });
  depthMat.onBeforeCompile = (shader) => windVertexPatch(shader, true);
  depthMat.customProgramCacheKey = () => 'real-foliage-depth-' + key;

  return { mat, depthMat };
}

function createImpostorMaterial() {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.90,
    metalness: 0.0,
    alphaTest: 0.44,
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aSlot;\nvarying float vSlot;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSlot = aSlot;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vSlot;')
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec2 impUv = vec2((vMapUv.x + floor(vSlot + 0.5)) * 0.25, vMapUv.y);
          vec4 sampledDiffuseColor = texture2D(map, impUv);
          diffuseColor *= sampledDiffuseColor;
        #endif`
      )
      .replace(
        '#include <alphatest_fragment>',
        `#include <alphatest_fragment>
diffuseColor.a = 1.0;`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
reflectedLight.directSpecular *= 0.04;
reflectedLight.indirectSpecular *= 0.08;`
      );
  };
  mat.customProgramCacheKey = () => 'real-tree-impostor';
  return mat;
}

function makeLeafPlaceholder(r, g, b) {
  const cv = document.createElement('canvas');
  cv.width = 64; cv.height = 64;
  const g2 = cv.getContext('2d');
  g2.clearRect(0, 0, 64, 64);
  g2.fillStyle = `rgb(${r},${g},${b})`;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const rad = 12 + (i % 3) * 5;
    g2.beginPath();
    g2.arc(32 + Math.cos(a) * rad, 32 + Math.sin(a) * rad, 11, 0, Math.PI * 2);
    g2.fill();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export function createRealTrees(ctx, buf) {
  const { world, heightAt, quality } = ctx;
  const stride = 8;
  const n = Math.floor(buf.byteLength / stride);
  const dv = new DataView(buf);
  const X = new Float32Array(n), Z = new Float32Array(n);
  const Hh = new Float32Array(n), R = new Float32Array(n), Y = new Float32Array(n);
  const T = new Uint8Array(n);
  const SP = new Uint8Array(n);   // 0 = Elm/Cottonwood Green, 1 = Autumn Maple/Oak, 2 = Conifer, 3 = Shrub
  const BARK = new Uint8Array(n); // 0 = bark, 1 = bark_conifer, 2 = bark_pale

  for (let i = 0; i < n; i++) {
    const o = i * stride;
    X[i] = dv.getInt16(o, true) / 10;
    Z[i] = dv.getInt16(o + 2, true) / 10;
    Hh[i] = Math.max(1.5, dv.getUint8(o + 4) * 0.25);
    R[i] = Math.max(0.8, dv.getUint8(o + 5) * 0.1);
    T[i] = dv.getUint8(o + 6);
    Y[i] = heightAt(X[i], Z[i]);

    const h = hash1(i * 17 + 3);
    if (T[i] === 1) {
      SP[i] = 2; BARK[i] = 1;
    } else if (T[i] === 2) {
      SP[i] = 3; BARK[i] = 0;
    } else {
      SP[i] = h < 0.44 ? 1 : 0;
      BARK[i] = hash1(i * 31 + 7) < 0.28 ? 2 : 0;
    }
  }

  if (ctx.__realTerrainSplat) stampTreeDripAO(ctx.__realTerrainSplat, { X, Z, R, T });
  if (ctx.__lamps?.filterTrees) ctx.__lamps.filterTrees(X, Z, R);

  const colors = new Array(n);
  const cTmp = new THREE.Color();
  const greenTints = [0xdbe6c8, 0xcadab8, 0xe4e8c4, 0xc0d2b4, 0xd4deb8];
  const autumnTints = [0xffdfa2, 0xf4c67c, 0xecb26c, 0xf8de96, 0xdaac72, 0xe8c284];
  const coniferTints = [0xd2e0ce, 0xc0d4c4, 0xc6d8c0, 0xdae2d0];
  for (let i = 0; i < n; i++) {
    const h = hash1(i * 53 + 11);
    const j = hash1(i * 97 + 19) - 0.5;
    if (SP[i] === 2) cTmp.setHex(coniferTints[Math.floor(h * coniferTints.length)]).offsetHSL(j * 0.02, 0, j * 0.08);
    else if (SP[i] === 1) cTmp.setHex(autumnTints[Math.floor(h * autumnTints.length)]).offsetHSL(j * 0.03, 0, j * 0.08);
    else cTmp.setHex(greenTints[Math.floor(h * greenTints.length)]).offsetHSL(j * 0.025, 0, j * 0.08);
    colors[i] = cTmp.clone();
  }

  // ---- Build proportional 10 m canonical skeletons + leaf card crowns (two distinct broadleaf shapes!) ----
  const skElm0 = buildTreeSkeleton('elm', 'lod0', 101);
  const skOak0 = buildTreeSkeleton('oak', 'lod0', 177);
  const skMap0 = buildTreeSkeleton('maple', 'lod0', 202);
  const skCon0 = buildTreeSkeleton('conifer', 'lod0', 303);
  const skShr0 = buildTreeSkeleton('shrub', 'lod0', 404);

  const crElm0 = buildCrownCards('elm', skElm0.tips, 'lod0', 111);
  const crOak0 = buildCrownCards('oak', skOak0.tips, 'lod0', 188);
  const crMap0 = buildCrownCards('maple', skMap0.tips, 'lod0', 222);
  const crCon0 = buildCrownCards('conifer', skCon0.tips, 'lod0', 333);
  const crShr0 = buildCrownCards('shrub', skShr0.tips, 'lod0', 444);

  const skElm1 = buildTreeSkeleton('elm', 'lod1', 101);
  const skCon1 = buildTreeSkeleton('conifer', 'lod1', 303);
  const crElm1 = buildCrownCards('elm', skElm1.tips, 'lod1', 511);
  const crMap1 = buildCrownCards('maple', skElm1.tips, 'lod1', 522);
  const crCon1 = buildCrownCards('conifer', skCon1.tips, 'lod1', 533);

  const impGeo = buildImpostorGeo();

  // ---- Materials ----
  const uWindTime = { value: 0 };
  const uWindAmp = { value: 1.0 };

  const barkMat = getGroundMaterial(ctx, 'bark');
  const barkConMat = getGroundMaterial(ctx, 'bark_conifer');
  const barkPaleMat = getGroundMaterial(ctx, 'bark_pale');

  const fDecid = createFoliageMaterial(uWindTime, uWindAmp, 'decid', true, 10.0, 0.44);
  const fAutumn = createFoliageMaterial(uWindTime, uWindAmp, 'autumn', true, 10.0, 0.44);
  const fConif = createFoliageMaterial(uWindTime, uWindAmp, 'conif', true, 10.0, 0.48);
  const impMat = createImpostorMaterial();

  const phGreen = makeLeafPlaceholder(84, 118, 56);
  const phAut = makeLeafPlaceholder(186, 128, 56);
  const phCon = makeLeafPlaceholder(54, 86, 52);
  fDecid.mat.map = fDecid.depthMat.map = phGreen;
  fAutumn.mat.map = fAutumn.depthMat.map = phAut;
  fConif.mat.map = fConif.depthMat.map = phCon;
  impMat.map = phGreen;

  let disposed = false;
  const ownedTextures = [phGreen, phAut, phCon];
  const attachFoliage = (pair, pattern) => {
    enqueueTieredTexture(ctx, pattern, {
      srgb: true, flipY: true, repeat: false, anisotropy: 4,
      onLoad(tex) {
        if (disposed) { tex.dispose(); return; }
        ownedTextures.push(tex);
        pair.mat.map = tex;
        pair.depthMat.map = tex;
        pair.mat.needsUpdate = true;
        pair.depthMat.needsUpdate = true;
      },
    });
  };
  attachFoliage(fDecid, 'trees/leaf-deciduous-{tier}.webp');
  attachFoliage(fAutumn, 'trees/leaf-autumn-{tier}.webp');
  attachFoliage(fConif, 'trees/leaf-conifer-{tier}.webp');
  enqueueTieredTexture(ctx, 'trees/impostor-atlas-{tier}.webp', {
    srgb: true, flipY: true, repeat: false, anisotropy: 4,
    onLoad(tex) {
      if (disposed) { tex.dispose(); return; }
      ownedTextures.push(tex);
      impMat.map = tex;
      impMat.needsUpdate = true;
    },
  });

  // ---- InstancedMeshes ----
  const mk = (geo, mat, cap, castShadow, useColor, depthMat = null, name = '') => {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, cap));
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    m.count = 0;
    m.frustumCulled = false;
    if (name) m.name = name;
    if (depthMat) m.customDepthMaterial = depthMat;
    if (useColor) {
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, cap) * 3), 3);
      m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    ctx.scene.add(m);
    return m;
  };

  const max0 = LOD0_CAP.high;
  const max1 = LOD1_CAP.high;

  const lod0ElmT = mk(skElm0.geo, barkMat, max0, true, false, null, 'trees-lod0-elm-trunk');
  const lod0OakT = mk(skOak0.geo, barkMat, max0, true, false, null, 'trees-lod0-oak-trunk');
  const lod0PaleT = mk(skMap0.geo, barkPaleMat, max0, true, false, null, 'trees-lod0-pale-trunk');
  const lod0ConT = mk(skCon0.geo, barkConMat, max0, true, false, null, 'trees-lod0-con-trunk');
  const lod0ShrT = mk(skShr0.geo, barkMat, max0, false, false, null, 'trees-lod0-shrub-trunk');

  const lod0ElmF = mk(crElm0, fDecid.mat, max0, true, true, fDecid.depthMat, 'trees-lod0-elm-leaf');
  const lod0OakF = mk(crOak0, fDecid.mat, max0, true, true, fDecid.depthMat, 'trees-lod0-oak-leaf');
  const lod0MapF = mk(crMap0, fAutumn.mat, max0, true, true, fAutumn.depthMat, 'trees-lod0-maple-leaf');
  const lod0ConF = mk(crCon0, fConif.mat, max0, true, true, fConif.depthMat, 'trees-lod0-con-leaf');
  const lod0ShrF = mk(crShr0, fDecid.mat, max0, true, true, fDecid.depthMat, 'trees-lod0-shrub-leaf');

  const lod1DecT = mk(skElm1.geo, barkMat, max1, false, false, null, 'trees-lod1-dec-trunk');
  const lod1ConT = mk(skCon1.geo, barkConMat, max1, false, false, null, 'trees-lod1-con-trunk');
  const lod1ElmF = mk(crElm1, fDecid.mat, max1, quality === 'high', true, fDecid.depthMat, 'trees-lod1-elm-leaf');
  const lod1MapF = mk(crMap1, fAutumn.mat, max1, quality === 'high', true, fAutumn.depthMat, 'trees-lod1-maple-leaf');
  const lod1ConF = mk(crCon1, fConif.mat, max1, quality === 'high', true, fConif.depthMat, 'trees-lod1-con-leaf');

  const impSlots = new Float32Array(n);
  const impGeoInst = impGeo.clone();
  impGeoInst.setAttribute('aSlot', new THREE.InstancedBufferAttribute(impSlots, 1));
  const lod2Imp = mk(impGeoInst, impMat, n, false, true, null, 'trees-lod2-impostors');
  lod2Imp.receiveShadow = false;

  // ---- Near-camera grass tufts & planting-bed shrubs ----
  const grassGeo = buildGrassTuftGeo();
  const grassPair = createFoliageMaterial(uWindTime, uWindAmp, 'grass', false, 1.0);
  grassPair.mat.map = phGreen;
  enqueueTieredTexture(ctx, 'trees/grass-tuft-{tier}.webp', {
    srgb: true, flipY: true, repeat: false, anisotropy: 4,
    onLoad(tex) {
      if (disposed) { tex.dispose(); return; }
      ownedTextures.push(tex);
      grassPair.mat.map = tex;
      grassPair.mat.needsUpdate = true;
    },
  });

  const grassPts = [];
  const shrubPts = [];
  {
    const rng = makeRng(7777);
    // docs/fix/C: the same test through a grid (src/world/spotgrid.js, compared with the plain scan in tools/perf)
    const isBlocked = createSpotBlocker(spotCandidates(world));

    // Keep ALL grass tufts cleanly off The Quad's landmark concrete perimeter walks (in both area & tree loops!)
    const quadArea = world.areas.find((a) => a.id === 'w354410223');
    const nearQuadWalk = (x, z) => {
      if (!quadArea?.ring) return false;
      const ring = quadArea.ring;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [ax, az] = ring[j], [bx, bz] = ring[i];
        const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
        if (Math.hypot(ax + dx * t - x, az + dz * t - z) < 6.8) return true;
      }
      return false;
    };

    for (const a of world.areas) {
      if (a.kind !== 'lawn' && a.kind !== 'garden' && a.kind !== 'water') continue;
      if (!a.ring || a.ring.length < 3) continue;
      const p0 = a.ring[0];
      if (Math.abs(p0[0]) > 600 || p0[1] < -1100 || p0[1] > 1000) continue;
      // Compute polygon centroid so lawn/garden tufts inset cleanly INSIDE the lawn
      let acx = 0, acz = 0;
      for (const [rx, rz] of a.ring) { acx += rx; acz += rz; }
      acx /= a.ring.length; acz /= a.ring.length;
      const isQuad = a.id === 'w354410223';
      for (let i = 0; i < a.ring.length; i++) {
        const [x0, z0] = a.ring[i], [x1, z1] = a.ring[(i + 1) % a.ring.length];
        const L = Math.hypot(x1 - x0, z1 - z0);
        if (L < 1.0) continue;
        const dx = (x1 - x0) / L, dz = (z1 - z0) / L;
        const step = a.kind === 'water' ? 1.8 : a.kind === 'garden' ? 2.0 : 3.4;
        for (let d = 0.6; d < L; d += step) {
          const ex = x0 + dx * d, ez = z0 + dz * d;
          const toCx = acx - ex, toCz = acz - ez;
          const cl = Math.hypot(toCx, toCz) || 1;
          const inset = a.kind === 'water'
            ? -(1.0 + rng() * 1.6)
            : isQuad ? (7.2 + rng() * 2.8) : (1.2 + rng() * 2.2);
          const gx = ex + (toCx / cl) * inset, gz = ez + (toCz / cl) * inset;
          if (a.kind !== 'water' && !inside(a.ring, gx, gz)) continue;
          if (isBlocked(gx, gz) || nearQuadWalk(gx, gz)) continue;
          const s = a.kind === 'water' ? (0.48 + rng() * 0.44) : (0.26 + rng() * 0.24);
          grassPts.push({ x: gx, y: heightAt(gx, gz) - 0.03, z: gz, s, rot: rng() * Math.PI * 2, shade: 0.78 + rng() * 0.34 });
          if (a.kind === 'garden' && rng() < 0.26 && shrubPts.length < 400) {
            shrubPts.push({ x: gx, y: heightAt(gx, gz) - 0.05, z: gz, s: 0.11 + rng() * 0.08, rot: rng() * Math.PI * 2 });
          }
        }
      }
    }
    for (let i = 0; i < n && grassPts.length < 7500; i += 2) {
      if (Math.abs(X[i]) > 560 || Z[i] < -1050 || Z[i] > 950) continue;
      for (let k = 0; k < 2; k++) {
        const a = rng() * Math.PI * 2, rad = 0.7 + rng() * 1.5;
        const gx = X[i] + Math.cos(a) * rad, gz = Z[i] + Math.sin(a) * rad;
        if (isBlocked(gx, gz) || nearQuadWalk(gx, gz)) continue;
        grassPts.push({ x: gx, y: heightAt(gx, gz) - 0.03, z: gz, s: 0.28 + rng() * 0.22, rot: rng() * Math.PI * 2, shade: 0.76 + rng() * 0.30 });
      }
    }
  }

  const grassMesh = mk(grassGeo, grassPair.mat, 900, false, true, null, 'real-grass-tufts');
  const bedShrubMesh = mk(crShr0, fDecid.mat, 180, true, true, fDecid.depthMat, 'real-planting-shrubs');

  // ---- Dynamic LOD Rebucketing (NEAR-UNIFORM PROPORTIONAL SCALING — ZERO STRETCHED LEAVES!) ----
  let lod0R = LOD0_R[quality] || LOD0_R.medium;
  let lod1R = LOD1_R[quality] || LOD1_R.medium;
  let lod0Cap = LOD0_CAP[quality] || LOD0_CAP.medium;
  let lod1Cap = LOD1_CAP[quality] || LOD1_CAP.medium;
  let grassR = GRASS_R[quality] ?? GRASS_R.medium;

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const cGrass = new THREE.Color();

  // Canonical geometry is 10 m tall with real-world radius (4.2 m decid, 2.25 m conif, 4.4 m shrub).
  // Keep conifers gracefully columnar (prevents thick telephone-pole trunks on tall narrow spruces!)
  // and keep broadleaf crowns proportional without stretching leaves or branches.
  function setInst(mesh, k, i, useCol) {
    const h = Hh[i], r = R[i], sp = SP[i];
    q.setFromAxisAngle(up, (i * 2.39996) % 6.28318);
    const sy = h / 10.0;
    const baseR = sp === 2 ? 2.25 : sp === 3 ? 4.4 : 4.2;
    const rawSx = r / baseR;
    const sx = sp === 2
      ? Math.max(sy * 0.54, Math.min(sy * 0.94, rawSx))
      : Math.max(sy * 0.72, Math.min(sy * 1.18, rawSx));
    sc.set(sx, sy, sx);
    ps.set(X[i], Y[i] - 0.14, Z[i]);
    m4.compose(ps, q, sc);
    mesh.setMatrixAt(k, m4);
    if (useCol) mesh.setColorAt(k, colors[i]);
  }

  let lastX = 1e9, lastZ = 1e9;
  function update(px, pz, force = false) {
    uWindTime.value = performance.now() * 0.001;
    const wState = ctx.getAtmosphere?.();
    if (wState && Number.isFinite(wState.wind)) {
      uWindAmp.value = Math.max(0.5, Math.min(2.6, 0.75 + wState.wind * 0.12));
    }

    if (!force && Math.hypot(px - lastX, pz - lastZ) < 16) return;
    lastX = px; lastZ = pz;

    const r0Sq = lod0R * lod0R, r1Sq = lod1R * lod1R;
    let k0ElmT = 0, k0OakT = 0, k0PaleT = 0, k0ConT = 0, k0ShrT = 0;
    let k0ElmF = 0, k0OakF = 0, k0MapF = 0, k0ConF = 0, k0ShrF = 0;
    let k1DecT = 0, k1ConT = 0, k1ElmF = 0, k1MapF = 0, k1ConF = 0;
    let k2 = 0, tot0 = 0, tot1 = 0;

    for (let i = 0; i < n; i++) {
      const dx = X[i] - px, dz = Z[i] - pz;
      const d2 = dx * dx + dz * dz;
      const sp = SP[i];

      if (d2 < r0Sq && tot0 < lod0Cap) {
        tot0++;
        if (sp === 2) {
          if (k0ConT < max0) { setInst(lod0ConT, k0ConT++, i, false); setInst(lod0ConF, k0ConF++, i, true); }
        } else if (sp === 3) {
          if (k0ShrT < max0) { setInst(lod0ShrT, k0ShrT++, i, false); setInst(lod0ShrF, k0ShrF++, i, true); }
        } else if (sp === 1) {
          if (k0MapF < max0) {
            if (BARK[i] === 2 && k0PaleT < max0) setInst(lod0PaleT, k0PaleT++, i, false);
            else if (k0ElmT < max0) setInst(lod0ElmT, k0ElmT++, i, false);
            setInst(lod0MapF, k0MapF++, i, true);
          }
        } else {
          // Alternate vase-shaped elm vs wide spreading oak/cottonwood so adjacent trees never repeat silhouettes!
          const useOak = (i & 1) === 1 && BARK[i] !== 2;
          if (useOak && k0OakF < max0) {
            if (k0OakT < max0) setInst(lod0OakT, k0OakT++, i, false);
            setInst(lod0OakF, k0OakF++, i, true);
          } else if (k0ElmF < max0) {
            if (BARK[i] === 2 && k0PaleT < max0) setInst(lod0PaleT, k0PaleT++, i, false);
            else if (k0ElmT < max0) setInst(lod0ElmT, k0ElmT++, i, false);
            setInst(lod0ElmF, k0ElmF++, i, true);
          }
        }
      } else if (d2 < r1Sq && tot1 < lod1Cap) {
        tot1++;
        if (sp === 2) {
          if (k1ConT < max1) { setInst(lod1ConT, k1ConT++, i, false); setInst(lod1ConF, k1ConF++, i, true); }
        } else if (sp === 1) {
          if (k1MapF < max1) {
            if (k1DecT < max1) setInst(lod1DecT, k1DecT++, i, false);
            setInst(lod1MapF, k1MapF++, i, true);
          }
        } else {
          if (k1ElmF < max1) {
            if (sp !== 3 && k1DecT < max1) setInst(lod1DecT, k1DecT++, i, false);
            setInst(lod1ElmF, k1ElmF++, i, true);
          }
        }
      } else {
        const h = Hh[i];
        const r = Math.max(h * (sp === 2 ? 0.30 : 0.42), Math.min(h * 0.65, R[i] * 1.12));
        q.setFromAxisAngle(up, (i * 2.39996) % 6.28318);
        sc.set(r, h, r);
        ps.set(X[i], Y[i] - 0.15, Z[i]);
        m4.compose(ps, q, sc);
        lod2Imp.setMatrixAt(k2, m4);
        lod2Imp.setColorAt(k2, colors[i]);
        impSlots[k2] = sp;
        k2++;
      }
    }

    const pairs = [
      [lod0ElmT, k0ElmT], [lod0OakT, k0OakT], [lod0PaleT, k0PaleT], [lod0ConT, k0ConT], [lod0ShrT, k0ShrT],
      [lod0ElmF, k0ElmF], [lod0OakF, k0OakF], [lod0MapF, k0MapF], [lod0ConF, k0ConF], [lod0ShrF, k0ShrF],
      [lod1DecT, k1DecT], [lod1ConT, k1ConT], [lod1ElmF, k1ElmF], [lod1MapF, k1MapF], [lod1ConF, k1ConF],
      [lod2Imp, k2],
    ];
    for (const [m, c] of pairs) {
      m.count = c;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    impGeoInst.attributes.aSlot.needsUpdate = true;

    let kg = 0, ks = 0;
    if (grassR > 0) {
      const g2 = grassR * grassR;
      for (let i = 0; i < grassPts.length && kg < 900; i++) {
        const g = grassPts[i];
        const dx = g.x - px, dz = g.z - pz;
        const d2 = dx * dx + dz * dz;
        if (d2 > g2) continue;
        const d = Math.sqrt(d2);
        const fade = d > grassR * 0.72 ? Math.max(0.05, 1 - (d - grassR * 0.72) / (grassR * 0.28)) : 1;
        q.setFromAxisAngle(up, g.rot);
        sc.set(g.s * fade, g.s * 1.15 * fade, g.s * fade);
        ps.set(g.x, g.y, g.z);
        m4.compose(ps, q, sc);
        grassMesh.setMatrixAt(kg, m4);
        cGrass.setRGB(g.shade * 0.90, g.shade * 0.96, g.shade * 0.80);
        grassMesh.setColorAt(kg, cGrass);
        kg++;
      }
      const s2 = (grassR * 1.7) * (grassR * 1.7);
      for (let i = 0; i < shrubPts.length && ks < 180; i++) {
        const sh = shrubPts[i];
        const dx = sh.x - px, dz = sh.z - pz;
        if (dx * dx + dz * dz > s2) continue;
        q.setFromAxisAngle(up, sh.rot);
        sc.set(sh.s, sh.s, sh.s);
        ps.set(sh.x, sh.y, sh.z);
        m4.compose(ps, q, sc);
        bedShrubMesh.setMatrixAt(ks, m4);
        cGrass.setHex(i % 4 === 0 ? 0xa4bc80 : 0x8ea86c);
        bedShrubMesh.setColorAt(ks, cGrass);
        ks++;
      }
    }
    grassMesh.count = kg;
    grassMesh.instanceMatrix.needsUpdate = true;
    grassMesh.instanceColor.needsUpdate = true;
    bedShrubMesh.count = ks;
    bedShrubMesh.instanceMatrix.needsUpdate = true;
    bedShrubMesh.instanceColor.needsUpdate = true;
  }

  const onQuality = (e) => {
    const qn = e?.detail?.quality ?? ctx.quality;
    lod0R = LOD0_R[qn] || LOD0_R.medium;
    lod1R = LOD1_R[qn] || LOD1_R.medium;
    lod0Cap = LOD0_CAP[qn] || LOD0_CAP.medium;
    lod1Cap = LOD1_CAP[qn] || LOD1_CAP.medium;
    grassR = GRASS_R[qn] ?? GRASS_R.medium;
    lod1ElmF.castShadow = lod1MapF.castShadow = lod1ConF.castShadow = (qn === 'high');
    if (lastX < 1e8) update(lastX, lastZ, true);
  };
  ctx.events?.addEventListener?.('quality', onQuality);

  const allMeshes = [
    lod0ElmT, lod0OakT, lod0PaleT, lod0ConT, lod0ShrT,
    lod0ElmF, lod0OakF, lod0MapF, lod0ConF, lod0ShrF,
    lod1DecT, lod1ConT, lod1ElmF, lod1MapF, lod1ConF,
    lod2Imp, grassMesh, bedShrubMesh,
  ];
  const ownedGeos = [
    skElm0.geo, skOak0.geo, skMap0.geo, skCon0.geo, skShr0.geo,
    crElm0, crOak0, crMap0, crCon0, crShr0,
    skElm1.geo, skCon1.geo, crElm1, crMap1, crCon1,
    impGeo, impGeoInst, grassGeo,
  ];
  const ownedMats = [
    fDecid.mat, fDecid.depthMat, fAutumn.mat, fAutumn.depthMat,
    fConif.mat, fConif.depthMat, impMat, grassPair.mat, grassPair.depthMat,
  ];
  function dispose() {
    if (disposed) return;
    disposed = true;
    ctx.events?.removeEventListener?.('quality', onQuality);
    for (const m of allMeshes) { ctx.scene.remove(m); m.dispose(); }
    for (const g of ownedGeos) g.dispose();
    // Dispose tree-owned foliage/depth/impostor materials & textures while preserving shared T1 bark materials!
    for (const mat of ownedMats) mat.dispose();
    for (const tex of ownedTextures) tex.dispose();
    ownedTextures.length = 0;
  }

  return {
    update,
    dispose,
    count: n,
    meshes: allMeshes,
    positions: { X, Z, Hh, R, T },
    get nearCap() { return lod0Cap + lod1Cap; },
    get nearR() { return lod1R; },
  };
}
