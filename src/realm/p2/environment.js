import { createTreeWells } from '../../world/tree-wells.js';
import { appendCurbAprons } from '../../world/curb-aprons.js';
import { roadMask } from '../../world/road-mask.js';
import { drapeSurface } from '../../world/drape.js';
import { joinedWalks, quadPromenades, ribbonNormal } from '../../world/walks.js';
import { placementSurface } from '../../world/placement.js';
import { createBridgeStructures, isDeck } from '../../world/bridges.js';
// Whole-campus Direction C ("Sierra Timber & Stone") environment builders — Lane N upgrade:
// 1. Seamless campus-to-town Sierra terrain (soft feathered campus transition, town residential
//    yards & street verges, postcard Quad mown turf + desire lines + tree drip-line AO,
//    plaza slab paving mask, Manzanita Lake shoreline grading, far-valley street/block fade)
// 2. Unified 1-draw-call anti-aliased paving for brick walks, concrete walks (+ steps),
//    asphalt streets with kerbs/gutters/markings, trails & rail (zero shimmer on mobile)
// 3. Sierra alpine reflective water (Manzanita Lake shore depth, sky Fresnel & night lamp reflections)
// 4. Sierra trees & December winter planting (layered conifers, bare-branch & autumn deciduous mix,
//    root-flared forked trunks, pop-free 40 m Bayer LOD crossfade, +0 draw calls)
// 5. Timber-and-copper campus lamps (M2 exact placement & LAMPLIGHT map in 2 instanced calls)
// 6. Lightweight campus-wide Sierra town props (folded into buildings draw call; lakeside benches untouched)

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createTerrain } from '../../world/terrain.js';
import { inside } from '../../world/roads.js';
import { NIGHT, LAMPLIGHT, lampOn } from '../../world/night.js';
import { analyzeFootprint, groundY } from '../../landmarks/lib.js';
import { RealmP2Builder } from './mesh.js';
import { LAYER } from './textures.js';
import { MODE } from './materials.js';
import {
  patchRealmGroundMat,
  patchRealmFarTerrainMat,
  createRealmRoadMaterial,
  createRealmWaterMaterial,
  ROAD_SURF,
} from './ground-shaders.js';
import { createRealmTreesEnhanced } from './ground-trees.js';

export const SIERRA_PALETTE = {
  grass: 0x6b803c,
  grassAlt: 0x849147,
  grassDry: 0xb19963,
  sage: 0x768362,
  dirt: 0x9c7e56,
  path: 0xb2a185,
  asphalt: 0x58534c,
  parking: 0x69625a,
  concrete: 0x9e9587,
  concreteWarm: 0xb9a88d,
  sandstone: 0xc4ab82,
  pitch: 0x5f803c,
  track: 0x9a543b,
  water: 0x2a6578,
  waterDeep: 0x1d4758,
  conifer: 0x294d3b,
  bannerMain: 0x234663,
  bannerTrim: 0xc9964a,
  awningA: 0x2e6258,
  awningB: 0xe6d6b5,
  horseCoat: 0x9a8f82,
  horseMane: 0x3f3c38,
  saddle: 0x2b5568,
};

function colStr(hex) {
  return '#' + new THREE.Color(hex).getHexString();
}

function hash2i(a, b) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

// Per-context link so createRealmTreesP2 can stamp exact canopy drip-line AO onto terrain canvases
// and register extra texture VRAM cleanly without leaks.
const GROUND_STATE = new WeakMap();

// ============================================================================
// 1. WHOLE-CAMPUS SEAMLESS SIERRA GROUND TEXTURES, PLAZA MASK & TERRAIN
// ============================================================================
function buildCampusTester(world) {
  const raw = world.meta.campus;
  if (!raw || raw.length < 3) return () => false;
  const ring = simplifyRing(raw, 3.0);
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const [x, z] of ring) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  return (x, z) => x >= x0 && x <= x1 && z >= z0 && z <= z1 && inside(ring, x, z);
}

function ringCentroid(ring) {
  let sx = 0, sz = 0;
  for (let i = 0; i < ring.length; i++) { sx += ring[i][0]; sz += ring[i][1]; }
  return [sx / ring.length, sz / ring.length];
}

function ringBoundsAndAxis(ring) {
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  let bestLen = 0, ax = 1, az = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x, z] = ring[i];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
    const [nx, nz] = ring[(i + 1) % ring.length];
    const len = Math.hypot(nx - x, nz - z);
    if (len > bestLen) { bestLen = len; ax = (nx - x) / (len || 1); az = (nz - z) / (len || 1); }
  }
  return { x0, x1, z0, z1, w: x1 - x0, d: z1 - z0, ax, az };
}

export function buildRealmGroundTextureP2(world, rect, res, renderer, tracker = null) {
  const P = SIERRA_PALETTE;
  const W = Math.round((rect.maxX - rect.minX) / res);
  const H = Math.round((rect.maxZ - rect.minZ) / res);
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const tx = (x) => (x - rect.minX) / res;
  const tz = (z) => (z - rect.minZ) / res;

  const traceRing = (ring) => {
    g.moveTo(tx(ring[0][0]), tz(ring[0][1]));
    for (let i = 1; i < ring.length; i++) g.lineTo(tx(ring[i][0]), tz(ring[i][1]));
    g.closePath();
  };
  const fillPoly = (a) => {
    g.beginPath();
    traceRing(a.ring || a.fp);
    for (const h of a.holes || []) traceRing(h);
    g.fill('evenodd');
  };
  const clipPoly = (a) => {
    g.beginPath();
    traceRing(a.ring || a.fp);
    for (const h of a.holes || []) traceRing(h);
    g.clip('evenodd');
  };

  // Warm Sierra high-desert valley base (harmonized across town, campus, and far valley!)
  g.fillStyle = '#a49164';
  g.fillRect(0, 0, W, H);

  // World-space deterministic broad terrain patches (IDENTICAL in fullTex & coreTex -> zero seam!)
  const dabCols = [colStr(P.sage), '#978158', colStr(P.grassDry), '#7f894b', '#8d835d'];
  const step = 28;
  const gx0 = Math.floor(rect.minX / step) - 1, gx1 = Math.ceil(rect.maxX / step) + 1;
  const gz0 = Math.floor(rect.minZ / step) - 1, gz1 = Math.ceil(rect.maxZ / step) + 1;
  for (let gz = gz0; gz <= gz1; gz++) {
    for (let gx = gx0; gx <= gx1; gx++) {
      const h0 = hash2i(gx, gz);
      const h1 = hash2i(gx + 31, gz - 17);
      const h2 = hash2i(gx - 53, gz + 71);
      const wx = (gx + h0) * step;
      const wz = (gz + h1) * step;
      const radX = (14 + h2 * 24) / res;
      const radY = radX * (0.55 + h0 * 0.65);
      g.fillStyle = dabCols[(Math.abs(gx * 7 + gz * 13) + Math.floor(h2 * 5)) % dabCols.length];
      g.globalAlpha = 0.14 + h1 * 0.14;
      g.beginPath();
      g.ellipse(tx(wx), tz(wz), radX, radY, h0 * Math.PI, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.globalAlpha = 1;

  const inRect = (ring) => ring.some(([x, z]) => x > rect.minX - 70 && x < rect.maxX + 70 && z > rect.minZ - 70 && z < rect.maxZ + 70);
  const inCampus = buildCampusTester(world);
  const areas = world.areas.filter((a) => inRect(a.ring));
  const blds = world.buildings.filter((bl) => inRect(bl.fp));

  // Softly feathered campus planting zone (NO hard polygon boundary line!)
  if (world.meta.campus) {
    g.lineJoin = 'round';
    g.lineCap = 'round';
    // Gentle wide multi-pass transition over ~110 m so campus melts organically into Reno blocks
    g.fillStyle = '#75824a';
    g.globalAlpha = 0.14;
    fillPoly({ ring: world.meta.campus });
    for (const [wM, a] of [[110, 0.045], [64, 0.055], [30, 0.06]]) {
      g.strokeStyle = '#7b844e';
      g.globalAlpha = a;
      g.lineWidth = wM / res;
      g.beginPath();
      traceRing(world.meta.campus);
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  // Town neighborhood residential yards & street planting strips (gives Reno blocks real ground life
  // outside the campus polygon so the campus-to-town transition reads as one continuous place!)
  const yardCols = ['#747d4a', '#7e8150', '#878158', '#6f7b48', '#8d8461'];
  for (let i = 0; i < blds.length; i++) {
    const bl = blds[i];
    const [cx, cz] = ringCentroid(bl.fp);
    if (inCampus(cx, cz)) continue;
    const h = hash2i(Math.round(cx), Math.round(cz));
    // Soft muted December neighborhood yard lot around every town house/apartment block
    g.strokeStyle = yardCols[Math.floor(h * yardCols.length) % yardCols.length];
    g.globalAlpha = 0.34 + h * 0.22;
    g.lineJoin = 'round';
    g.lineWidth = (11 + h * 11) / res;
    g.beginPath();
    traceRing(bl.fp);
    g.stroke();
  }
  g.globalAlpha = 1;

  // Town & campus street planting verges / sidewalk corridors along vehicular roads
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const r of world.roads) {
    if (r.tunnel || !inRect(r.pts)) continue;
    const isVeh = ['residential', 'tertiary', 'secondary', 'primary', 'service'].includes(r.kind);
    if (!isVeh) continue;
    const rw = (r.w || 7) / res;
    // Soft muted verge/parkway strip flanking every street block (ties town streets together!)
    g.strokeStyle = '#8b8368';
    g.globalAlpha = 0.34;
    g.lineWidth = rw + 7.5 / res;
    g.beginPath();
    g.moveTo(tx(r.pts[0][0]), tz(r.pts[0][1]));
    for (let i = 1; i < r.pts.length; i++) g.lineTo(tx(r.pts[i][0]), tz(r.pts[i][1]));
    g.stroke();
  }
  g.globalAlpha = 1;

  // Fill OSM land-use areas in clean Painter's order
  const order = ['scrub', 'wood', 'cemetery', 'lawn', 'garden', 'playground', 'sand', 'construction', 'paved', 'parking', 'pitch', 'track', 'water'];
  const colors = {
    scrub: P.sage,
    wood: 0x3f5436,
    cemetery: 0x67793c,
    lawn: 0x687d3b,
    garden: 0x738442,
    playground: P.dirt,
    sand: P.sandstone,
    construction: P.dirt,
    paved: 0xb2a58e,
    parking: 0x5c574f,
    pitch: P.pitch,
    track: P.track,
    water: 0x153442,
  };
  for (const k of order) {
    g.fillStyle = colStr(colors[k]);
    for (const a of areas) if (a.kind === k) fillPoly(a);
  }

  // ---- LAWNS: mown variation, December sun/shade warmth & crisp edges against paving ----
  const paintMownPolygon = (a, isQuad = false) => {
    const bb = ringBoundsAndAxis(a.ring);
    if (bb.w < 6 && bb.d < 6) return;
    g.save();
    clipPoly(a);

    // 1. World-space organic December turf warmth/moisture mottling (sunlit dormant gold-olive vs lush shaded moss)
    const mStep = isQuad ? 9 : 14;
    const mx0 = Math.floor(bb.x0 / mStep), mx1 = Math.ceil(bb.x1 / mStep);
    const mz0 = Math.floor(bb.z0 / mStep), mz1 = Math.ceil(bb.z1 / mStep);
    for (let mz = mz0; mz <= mz1; mz++) {
      for (let mx = mx0; mx <= mx1; mx++) {
        const h0 = hash2i(mx * 3 + 11, mz * 5 - 7);
        const h1 = hash2i(mx * 7 - 19, mz * 3 + 23);
        const wx = (mx + h0) * mStep;
        const wz = (mz + h1) * mStep;
        const rx = ((isQuad ? 5.5 : 8) + h0 * (isQuad ? 7.5 : 11)) / res;
        const ry = rx * (0.55 + h1 * 0.55);
        g.fillStyle = h1 < 0.36 ? '#8b9248' : (h1 < 0.68 ? '#556c32' : '#9c8c50');
        g.globalAlpha = isQuad ? (0.14 + h0 * 0.14) : (0.10 + h0 * 0.12);
        g.beginPath();
        g.ellipse(tx(wx), tz(wz), rx, ry, h0 * Math.PI, 0, Math.PI * 2);
        g.fill();
      }
    }

    // 2. Mown turf bands along the lawn's principal axis!
    if (res <= 1.05 || isQuad) {
      let ax = bb.ax, az = bb.az;
      let cx = (bb.x0 + bb.x1) * 0.5, cz = (bb.z0 + bb.z1) * 0.5;
      let halfSpan = Math.hypot(bb.w, bb.d) * 0.56;
      if (isQuad) {
        const qf = analyzeFootprint(a.ring, [0.21, 0.98]);
        cx = qf.cx; cz = qf.cz;
        ax = qf.fx; az = qf.fz; // North-South along Morrill <-> Mackay axis!
        halfSpan = Math.max(qf.hw, qf.hd) + 8;
      }
      const px = -az, pz = ax; // perpendicular to mowing stripe
      const stripeW = isQuad ? 3.2 : (a.kind === 'pitch' ? 4.8 : 4.0);
      const count = Math.ceil((halfSpan * 2) / stripeW);
      g.lineCap = 'butt';
      for (let i = -count; i <= count; i++) {
        if ((i & 1) !== 0) continue;
        const off = i * stripeW;
        const sx = cx + px * off, sz = cz + pz * off;
        g.strokeStyle = isQuad ? '#94a24f' : '#85964a';
        g.globalAlpha = isQuad ? 0.17 : (a.kind === 'pitch' ? 0.18 : 0.11);
        g.lineWidth = stripeW / res;
        g.beginPath();
        g.moveTo(tx(sx - ax * halfSpan), tz(sz - az * halfSpan));
        g.lineTo(tx(sx + ax * halfSpan), tz(sz + az * halfSpan));
        g.stroke();
      }
      // Quad manicured perimeter headland pass (real groundskeepers mow a border frame!)
      if (isQuad) {
        g.strokeStyle = '#5d7434';
        g.globalAlpha = 0.22;
        g.lineWidth = 7.2 / res;
        g.beginPath(); traceRing(a.ring); g.stroke();
      }
    }

    // 3. Quad Postcard Special: natural worn student desire lines across corners & subtle foot traffic!
    if (isQuad) {
      const qf = analyzeFootprint(a.ring, [0.21, 0.98]);
      const drawDesire = (ptsW, widthM, alpha) => {
        g.lineCap = 'round';
        g.lineJoin = 'round';
        // Outer thinned-grass transition
        g.strokeStyle = '#8b834d';
        g.globalAlpha = alpha * 0.65;
        g.lineWidth = (widthM * 2.1) / res;
        g.beginPath();
        g.moveTo(tx(ptsW[0][0]), tz(ptsW[0][1]));
        for (let i = 1; i < ptsW.length; i++) g.lineTo(tx(ptsW[i][0]), tz(ptsW[i][1]));
        g.stroke();
        // Inner worn compacted warm-earth trail
        g.strokeStyle = '#9c8459';
        g.globalAlpha = alpha;
        g.lineWidth = widthM / res;
        g.stroke();
      };
      const hw = qf.hw - 1.2, hd = qf.hd - 1.8;
      // 4 classic rounded corner cut-through desire arcs
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          drawDesire([
            qf.toWorld(sx * (hw + 1), sz * (hd - 12)),
            qf.toWorld(sx * (hw - 4.2), sz * (hd - 4.6)),
            qf.toWorld(sx * (hw - 11.5), sz * (hd + 1)),
          ], 1.35, 0.25);
        }
      }
      // Two gentle organic diagonal cross-Quad student trails (Mackay <-> flank halls <-> Morrill)
      drawDesire([
        qf.toWorld(-hw - 0.5, -hd * 0.26),
        qf.toWorld(-hw * 0.25, -hd * 0.04),
        qf.toWorld(hw * 0.35, hd * 0.14),
        qf.toWorld(hw + 0.5, hd * 0.34),
      ], 1.15, 0.16);
      drawDesire([
        qf.toWorld(hw + 0.5, -hd * 0.32),
        qf.toWorld(hw * 0.15, -hd * 0.10),
        qf.toWorld(-hw * 0.35, hd * 0.12),
        qf.toWorld(-hw - 0.5, hd * 0.38),
      ], 1.10, 0.14);
    }

    // 4. Crisp mowed-edge border & subtle compacted edge lip against paving
    g.strokeStyle = '#8b7b53';
    g.globalAlpha = isQuad ? 0.28 : 0.18;
    g.lineWidth = (isQuad ? 3.2 : 2.2) / res;
    g.beginPath(); traceRing(a.ring); g.stroke();
    g.strokeStyle = 'rgba(28,34,16,0.34)';
    g.globalAlpha = 1;
    g.lineWidth = (isQuad ? 1.1 : 0.9) / res;
    g.beginPath(); traceRing(a.ring); g.stroke();

    // Sports pitch subtle chalk boundary
    if (a.kind === 'pitch') {
      g.strokeStyle = 'rgba(244,240,228,0.52)';
      g.lineWidth = Math.max(0.7, 0.55 / res);
      g.beginPath(); traceRing(a.ring); g.stroke();
    }

    g.restore();
  };

  for (const a of areas) {
    if (a.id === 'w354410223') paintMownPolygon(a, true);
    else if (a.kind === 'lawn' || a.kind === 'pitch' || a.kind === 'garden' || a.kind === 'cemetery') {
      paintMownPolygon(a, false);
    }
  }

  // ---- PLAZAS & PARKING LOTS: crisp granite border kerbs & subtle drive-aisle texture ----
  for (const a of areas) {
    if (a.kind === 'paved') {
      g.save();
      clipPoly(a);
      // Warm Sierra stone courtyard tonal mottling
      g.strokeStyle = '#978b77';
      g.globalAlpha = 0.42;
      g.lineWidth = 2.6 / res;
      g.beginPath(); traceRing(a.ring); g.stroke();
      g.strokeStyle = 'rgba(30,24,18,0.30)';
      g.globalAlpha = 1;
      g.lineWidth = 0.9 / res;
      g.beginPath(); traceRing(a.ring); g.stroke();
      g.restore();
    } else if (a.kind === 'parking') {
      g.save();
      g.strokeStyle = '#a09788';
      g.globalAlpha = 0.48;
      g.lineWidth = 1.4 / res;
      g.beginPath(); traceRing(a.ring); g.stroke();
      g.restore();
    }
  }

  // ---- MANZANITA LAKE & POND SHORELINE GRADING (lush bank -> wet cobble -> submerged bed!) ----
  for (const a of areas) {
    if (a.kind !== 'water' || a.ring.length > 250) continue;
    g.save();
    g.lineJoin = 'round';
    // Outward moist lakeside sedge/moss embankment
    g.strokeStyle = '#536734';
    g.globalAlpha = 0.42;
    g.lineWidth = 10.0 / res;
    g.beginPath(); traceRing(a.ring); g.stroke();
    // Damp darkened granite-pebble waterline band right under lakeside boulders
    g.strokeStyle = '#474238';
    g.globalAlpha = 0.72;
    g.lineWidth = 3.6 / res;
    g.beginPath(); traceRing(a.ring); g.stroke();
    // Submerged shallow river-stone bank inside the water polygon
    clipPoly(a);
    g.fillStyle = '#102936';
    fillPoly(a);
    g.strokeStyle = '#2d4b4a';
    g.globalAlpha = 0.65;
    g.lineWidth = 7.5 / res;
    g.beginPath(); traceRing(a.ring); g.stroke();
    g.strokeStyle = '#434c3c';
    g.globalAlpha = 0.55;
    g.lineWidth = 3.0 / res;
    g.beginPath(); traceRing(a.ring); g.stroke();
    for (const h of a.holes || []) {
      g.strokeStyle = '#2d4b4a';
      g.globalAlpha = 0.65;
      g.lineWidth = 6.5 / res;
      g.beginPath(); traceRing(h); g.stroke();
      g.strokeStyle = '#4a4538';
      g.globalAlpha = 0.72;
      g.lineWidth = 2.6 / res;
      g.beginPath(); traceRing(h); g.stroke();
    }
    g.restore();
  }

  // ---- TAILORED PATH SHOULDERS & CRISP KERB-EDGE SHADOWS ALONG ALL ROADS/WALKWAYS ----
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const r of world.roads) {
    if (r.tunnel || !inRect(r.pts)) continue;
    const isFoot = ['footway', 'path', 'pedestrian', 'steps', 'cycleway'].includes(r.kind);
    const rw = (r.w || (isFoot ? 2.5 : 6)) / res;
    // Soft compacted verge (subtle worn grass margin next to walks)
    g.strokeStyle = isFoot ? '#887852' : '#7f7763';
    g.globalAlpha = isFoot ? 0.26 : 0.24;
    g.lineWidth = rw + (isFoot ? 2.4 : 2.8) / res;
    g.beginPath();
    g.moveTo(tx(r.pts[0][0]), tz(r.pts[0][1]));
    for (let i = 1; i < r.pts.length; i++) g.lineTo(tx(r.pts[i][0]), tz(r.pts[i][1]));
    g.stroke();
    // Crisp narrow dark kerb-shadow crease right where paving meets turf
    g.strokeStyle = 'rgba(24,20,14,0.28)';
    g.globalAlpha = 1;
    g.lineWidth = rw + 0.85 / res;
    g.stroke();
  }
  g.globalAlpha = 1;

  // ---- WARM STONE APRONS & BAKED CONTACT AO SHADOW AROUND EVERY BUILDING ----
  for (const bl of blds) {
    g.strokeStyle = '#978b75';
    g.globalAlpha = 0.44;
    g.lineWidth = 3.8 / res;
    g.beginPath(); traceRing(bl.fp); g.stroke();
    g.strokeStyle = 'rgba(20,15,10,0.38)';
    g.globalAlpha = 1;
    g.lineWidth = 2.2 / res;
    g.beginPath(); traceRing(bl.fp); g.stroke();
    g.fillStyle = colStr(P.concrete);
    fillPoly(bl);
  }
  g.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  if (tracker) {
    tracker.push({ name: `p2_ground_${W}x${H}`, width: W, height: H, layers: 1, vramBytes: Math.round(W * H * 4 * 1.3333) });
  }
  return tex;
}

// Compact 1-channel R8 mask rasterizing paved campus plazas for crisp anti-aliased shader slab joints
function buildPlazaMaskTexture(world, rect, quality, renderer, tracker) {
  const W = quality === 'low' ? 256 : 512;
  const H = quality === 'low' ? 512 : 1024;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#000000';
  g.fillRect(0, 0, W, H);

  const sx = W / (rect.maxX - rect.minX);
  const sz = H / (rect.maxZ - rect.minZ);
  const trace = (ring) => {
    g.moveTo((ring[0][0] - rect.minX) * sx, (ring[0][1] - rect.minZ) * sz);
    for (let i = 1; i < ring.length; i++) g.lineTo((ring[i][0] - rect.minX) * sx, (ring[i][1] - rect.minZ) * sz);
    g.closePath();
  };

  g.fillStyle = '#ffffff';
  for (const a of world.areas) {
    if (a.kind !== 'paved') continue;
    g.beginPath();
    trace(a.ring);
    for (const h of a.holes || []) trace(h);
    g.fill('evenodd');
  }

  const rgba = g.getImageData(0, 0, W, H).data;
  const data = new Uint8Array(W * H);
  for (let i = 0; i < data.length; i++) data[i] = rgba[i * 4];

  const tex = new THREE.DataTexture(data, W, H, THREE.RedFormat, THREE.UnsignedByteType);
  tex.unpackAlignment = 1;
  tex.flipY = false;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  if (renderer?.capabilities) tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  tex.needsUpdate = true;

  if (tracker) {
    tracker.push({ name: `n_plaza_mask_${W}x${H}`, width: W, height: H, layers: 1, vramBytes: Math.round(W * H * 1.3333) });
  }
  return tex;
}

// Stamp real tree canopy drip-line ground shade & root-collar humus directly onto terrain canvases!
function stampTreeGroundAO(state, { n, X, Z, R, T, IS_BARE }) {
  const stampCanvas = (tex, rect, res, isCore) => {
    const cv = tex?.image;
    if (!cv) return;
    const g = cv.getContext('2d');
    if (!g) return;
    const tx = (x) => (x - rect.minX) / res;
    const tz = (z) => (z - rect.minZ) / res;

    g.save();
    for (let i = 0; i < n; i++) {
      const x = X[i], z = Z[i];
      if (x < rect.minX - 14 || x > rect.maxX + 14 || z < rect.minZ - 14 || z > rect.maxZ + 14) continue;
      const r = R[i];
      const t = T[i];
      const bare = IS_BARE[i];
      const cx = tx(x + r * 0.14);
      const cz = tz(z - r * 0.10);
      const rad = Math.max(1.6, r * (t === 1 ? 1.08 : 1.15)) / res;
      if (rad < 0.7) continue;

      // Soft canopy drip-line shade (richer under evergreens/full leaves, delicate under bare winter elms)
      const str = t === 1 ? 0.30 : (t === 2 ? 0.18 : (bare ? 0.15 : 0.24));
      const grad = g.createRadialGradient(cx, cz, rad * 0.12, cx, cz, rad);
      grad.addColorStop(0, `rgba(18,24,10,${str})`);
      grad.addColorStop(0.58, `rgba(22,28,12,${str * 0.55})`);
      grad.addColorStop(1, 'rgba(22,28,12,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(cx, cz, rad, 0, Math.PI * 2);
      g.fill();

      // Core-res trunk root-collar mulch/humus + subtle December fallen-leaf / pine-duff ring!
      if (isCore && t !== 2) {
        const rx = tx(x), rz = tz(z);
        const cr = Math.max(0.95, Math.min(2.2, r * 0.36)) / res;
        g.fillStyle = t === 1 ? 'rgba(44,34,22,0.34)' : (bare ? 'rgba(98,68,36,0.24)' : 'rgba(72,52,28,0.28)');
        g.beginPath();
        g.arc(rx, rz, cr, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.restore();
    tex.needsUpdate = true;
  };

  stampCanvas(state.coreTex, state.coreRect, state.coreRes, true);
  stampCanvas(state.fullTex, state.fullRect, state.fullRes, false);
}

export function createRealmTerrainP2(ctx) {
  const t0 = performance.now();
  const tracker = [];
  const fullRect = ctx.world.meta.bounds;
  const fullRes = 2;
  const fullTex = buildRealmGroundTextureP2(ctx.world, fullRect, fullRes, ctx.renderer, tracker);

  // Full Milestone 2 campus coreRect covering north medical/stadium through south residence halls & Quad
  const coreRect = { minX: -520, maxX: 504, minZ: -1080, maxZ: 968 };
  const coreRes = ctx.quality === 'high' ? 0.5 : 1;
  const coreTex = buildRealmGroundTextureP2(ctx.world, coreRect, coreRes, ctx.renderer, tracker);
  const plazaMaskTex = buildPlazaMaskTexture(ctx.world, coreRect, ctx.quality, ctx.renderer, tracker);

  const terrCtx = { ...ctx, palette: { ...ctx.palette, ...SIERRA_PALETTE } };
  const terrain = createTerrain(terrCtx, fullTex, { tex: coreTex, rect: coreRect });

  // Upgrade mid & far terrain materials immediately (+0 draw calls, +0 tris!)
  const elev0 = ctx.world.meta.origin?.elev0 ?? 1370;
  const [, midMesh, farMesh] = terrain.meshes();
  if (midMesh?.material) {
    patchRealmGroundMat(midMesh.material, { plazaMaskTex, coreRect, worldBounds: fullRect, tag: 'mid' });
  }
  if (farMesh) {
    patchRealmFarTerrainMat(farMesh, { worldBounds: fullRect, elev0 });
  }

  // Upgrade lazily-created near terrain mesh on first terrain.update()
  let nearPatched = false;
  const baseUpdate = terrain.update.bind(terrain);
  terrain.update = (px, pz) => {
    baseUpdate(px, pz);
    if (!nearPatched) {
      const [nearMesh] = terrain.meshes();
      if (nearMesh?.material) {
        patchRealmGroundMat(nearMesh.material, { plazaMaskTex, coreRect, worldBounds: fullRect, tag: 'near' });
        nearPatched = true;
      }
    }
  };

  GROUND_STATE.set(ctx, { fullTex, fullRect, fullRes, coreTex, coreRect, coreRes, tracker });
  terrain.groundStats = { buildMs: Math.round(performance.now() - t0), tracker };
  return terrain;
}

// ============================================================================
// 2. UNIFIED 1-DRAW-CALL PAVING: BRICK WALKS, CONCRETE WALKS, ASPHALT, TRAILS
// ============================================================================
const ROAD_ORDER = {
  track: 0, path: 1, footway: 2, steps: 2, cycleway: 2, pedestrian: 3,
  service: 4, residential: 5, tertiary: 6, secondary: 7, primary: 8, motorway: 9, rail: 10,
};

function classifyRoadSurface(r, qf) {
  if (r.kind === 'rail') return ROAD_SURF.RAIL;
  if (r.kind === 'track' || r.kind === 'path') return ROAD_SURF.TRAIL;
  if (r.kind === 'steps') return ROAD_SURF.STEPS;
  if (r.kind === 'pedestrian') return ROAD_SURF.BRICK;
  if (r.kind === 'footway' || r.kind === 'cycleway') {
    // Historic Quad perimeter & primary ceremonial walks around Morrill / Mackay / Quad precinct are
    // warm UNR heritage brick; connecting campus walks & town sidewalks stay crisp scored concrete!
    if (qf && r.pts.length >= 2) {
      let insideQuadBand = 0;
      for (const [x, z] of r.pts) {
        const [lx, lz] = qf.toLocal(x, z);
        if (Math.abs(lx) < qf.hw + 14 && Math.abs(lz) < qf.hd + 14) insideQuadBand++;
      }
      if (insideQuadBand / r.pts.length >= 0.72 && (r.w || 2.5) >= 2.4) return ROAD_SURF.BRICK;
    }
    return ROAD_SURF.CONCRETE;
  }
  return ROAD_SURF.ASPHALT;
}

export function createRealmRoadsP2(ctx, textures) {
  createBridgeStructures(ctx);
  createTreeWells(ctx);
  const { world, heightAt } = ctx;
  const pos = [], uv = [], col = [], roadData = [], roadRight = [], idx = [];
  const quadArea = world.areas.find((a) => a.id === 'w354410223');
  const qf = quadArea ? analyzeFootprint(quadArea.ring, [0.21, 0.98]) : null;

  const pushRibbon = (pts, w, lift, bridge, surf, road = null) => {
    const firstVertex = pos.length / 3, firstIndex = idx.length;
    const P2 = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
      const L = Math.hypot(x1 - x0, z1 - z0);
      const n = Math.max(1, Math.ceil(L / 3.0));
      for (let k = 0; k < n; k++) P2.push([x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n]);
    }
    P2.push(pts[pts.length - 1]);
    if (P2.length < 2) return;
    let yb0 = 0, yb1 = 0;
    if (bridge) { yb0 = heightAt(P2[0][0], P2[0][1]); yb1 = heightAt(P2[P2.length - 1][0], P2[P2.length - 1][1]); }
    let along = 0;
    const hw = w * 0.5;

    for (let i = 0; i < P2.length; i++) {
      const [x, z] = P2[i];
      if (i > 0) along += Math.hypot(x - P2[i - 1][0], z - P2[i - 1][1]);
      const [nx, nz] = ribbonNormal(P2, i);
      const t = i / (P2.length - 1);
      const yl = bridge ? yb0 + (yb1 - yb0) * t : heightAt(x + nx * hw, z + nz * hw);
      const yr = bridge ? yb0 + (yb1 - yb0) * t : heightAt(x - nx * hw, z - nz * hw);
      const yc = bridge ? yl : heightAt(x, z);
      const base = pos.length / 3;
      const crownTol = w >= 6 ? 0.04 : 0.12;
      pos.push(
        x + nx * hw, Math.max(yl, yc - crownTol) + lift, z + nz * hw,
        x - nx * hw, Math.max(yr, yc - crownTol) + lift, z - nz * hw,
      );
      col.push(1, 1, 1, 1, 1, 1);
      uv.push(0, along / 3.6, 1, along / 3.6);
      roadData.push(
        hw, along, hw, surf,
        -hw, along, hw, surf,
      );
      roadRight.push(nx, nz, nx, nz);
      if (i > 0) idx.push(base - 2, base, base - 1, base - 1, base, base + 1);
    }
    const attributes = [[uv, 2], [col, 3], [roadData, 4], [roadRight, 2]];
    if (!bridge) drapeSurface(pos, idx, firstVertex, firstIndex, heightAt, lift, attributes);
    if (road) trim(pos, idx, firstIndex, attributes, road);
  };

  const roads = joinedWalks(world.roads).filter((r) => !r.tunnel && !isDeck(r)).sort((a, b) => (ROAD_ORDER[a.kind] ?? 0) - (ROAD_ORDER[b.kind] ?? 0));
  const trim = roadMask(roads, r => ['footway','path','pedestrian','cycleway'].includes(r.kind) ? Math.max(2.7,r.w) : r.w);
  appendCurbAprons(world, heightAt, trim, pos, idx, 0.094, (x, z) => {
    uv.push(x / 3.6, z / 3.6);
    col.push(1, 1, 1);
    roadData.push(0, z, 1.35, ROAD_SURF.CONCRETE);
    roadRight.push(1, 0);
  });
  for (const r of roads) {
    const surf = classifyRoadSurface(r, qf);
    const isFoot = surf === ROAD_SURF.BRICK || surf === ROAD_SURF.CONCRETE || surf === ROAD_SURF.STEPS || surf === ROAD_SURF.TRAIL;
    const lift = surf === ROAD_SURF.BRICK
      ? 0.102
      : isFoot
        ? 0.094
        : 0.055 + 0.008 * (ROAD_ORDER[r.kind] ?? 0);
    const w = isFoot ? Math.max(2.7, r.w || 2.7) : (r.w || 6);
    pushRibbon(r.pts, w, lift, r.bridge, surf, r);
  }

  // Iconic Quad perimeter brick promenades (clean granite-edged heritage kiln brick)
  for (const { pts, w } of quadPromenades(qf)) {
    pushRibbon(pts, w, w === 3.8 ? 0.108 : 0.112, false, ROAD_SURF.BRICK);
  }

  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aRoadData', new THREE.Float32BufferAttribute(roadData, 4));
  g.setAttribute('aRoadRight', new THREE.Float32BufferAttribute(roadRight, 2));
  g.setIndex(idx);
  const nrm = new Float32Array(pos.length);
  for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.computeBoundingSphere();

  const mat = createRealmRoadMaterial(textures);
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'realm-roads';
  mesh.receiveShadow = true;
  ctx.scene.add(mesh);
  return mesh;
}

// ============================================================================
// 3. MANZANITA LAKE & SIERRA ALPINE WATER (Shore-depth tessellation + Fresnel)
// ============================================================================
function pointToSegmentDistSq(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  if (l2 < 1e-8) return (px - ax) * (px - ax) + (pz - az) * (pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  const qx = ax + dx * t, qz = az + dz * t;
  return (px - qx) * (px - qx) + (pz - qz) * (pz - qz);
}

function minShoreDist(x, z, rings) {
  let best = 1e9;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const d2 = pointToSegmentDistSq(x, z, a[0], a[1], b[0], b[1]);
      if (d2 < best) best = d2;
    }
  }
  return Math.sqrt(best);
}

// Subdivide long interior water triangles (preserves exact shoreline & hole edges with zero cracks!)
function refineWaterGeometry(geo, maxEdge, maxPasses = 3) {
  let nonIdx = geo.index ? geo.toNonIndexed() : geo;
  let pos = Array.from(nonIdx.attributes.position.array);
  if (nonIdx !== geo) nonIdx.dispose();

  for (let pass = 0; pass < maxPasses; pass++) {
    const next = [];
    let splitAny = false;
    for (let i = 0; i < pos.length; i += 9) {
      const ax = pos[i], ay = pos[i + 1], az = pos[i + 2];
      const bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5];
      const cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8];
      const dAB = Math.hypot(bx - ax, bz - az);
      const dBC = Math.hypot(cx - bx, cz - bz);
      const dCA = Math.hypot(ax - cx, az - cz);
      const maxD = Math.max(dAB, dBC, dCA);
      if (maxD <= maxEdge) {
        next.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      } else {
        splitAny = true;
        if (dAB >= dBC && dAB >= dCA) {
          const mx = (ax + bx) * 0.5, my = (ay + by) * 0.5, mz = (az + bz) * 0.5;
          next.push(ax, ay, az, mx, my, mz, cx, cy, cz, mx, my, mz, bx, by, bz, cx, cy, cz);
        } else if (dBC >= dCA) {
          const mx = (bx + cx) * 0.5, my = (by + cy) * 0.5, mz = (bz + cz) * 0.5;
          next.push(ax, ay, az, bx, by, bz, mx, my, mz, ax, ay, az, mx, my, mz, cx, cy, cz);
        } else {
          const mx = (cx + ax) * 0.5, my = (cy + ay) * 0.5, mz = (cz + az) * 0.5;
          next.push(ax, ay, az, bx, by, bz, mx, my, mz, mx, my, mz, bx, by, bz, cx, cy, cz);
        }
      }
    }
    pos = next;
    if (!splitAny) break;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const nrm = new Float32Array(pos.length);
  for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  return out;
}

export function createRealmWaterP2(ctx, textures) {
  const { world, heightAt } = ctx;
  const geos = [];
  for (const a of world.areas) {
    if (a.kind !== 'water') continue;
    const ring = a.ring;
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (const [x, z] of ring) {
      minx = Math.min(minx, x); maxx = Math.max(maxx, x);
      minz = Math.min(minz, z); maxz = Math.max(maxz, z);
    }
    // Exact Milestone 2 water level formula & a._level contract for Manzanita Lake landmark!
    const hs = [];
    const step = Math.max(2, Math.min(maxx - minx, maxz - minz) / 12);
    for (let x = minx; x <= maxx; x += step) {
      for (let z = minz; z <= maxz; z += step) if (inside(ring, x, z)) hs.push(heightAt(x, z));
    }
    if (!hs.length) for (const [x, z] of ring) hs.push(heightAt(x, z));
    hs.sort((p, q) => p - q);
    const level = hs[Math.floor(hs.length * 0.3)] + 0.15;

    const shape = new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z)));
    for (const h of a.holes || []) shape.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
    const baseGeo = new THREE.ShapeGeometry(shape);
    baseGeo.rotateX(-Math.PI / 2);
    baseGeo.translate(0, level, 0);

    // Compact lakes (Manzanita Lake, Herman's Pond, Highland Reservoir) get smooth shore-depth tessellation!
    const isCompactLake = ring.length < 250;
    const g = isCompactLake ? refineWaterGeometry(baseGeo, 7.5, 4) : (baseGeo.index ? baseGeo.toNonIndexed() : baseGeo);
    if (g !== baseGeo) baseGeo.dispose();

    const pos = g.attributes.position;
    const uvs = new Float32Array(pos.count * 2);
    const shore = new Float32Array(pos.count);
    const allRings = isCompactLake ? [ring, ...(a.holes || [])] : null;
    for (let i = 0; i < pos.count; i++) {
      const wx = pos.getX(i), wz = pos.getZ(i);
      uvs[i * 2] = wx / 14;
      uvs[i * 2 + 1] = wz / 14;
      shore[i] = isCompactLake ? minShoreDist(wx, wz, allRings) : 14.0;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    g.setAttribute('aShoreDist', new THREE.BufferAttribute(shore, 1));
    geos.push(g);
    a._level = level;
  }

  if (!geos.length) return null;
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();

  const { mat, syncWaterUniforms } = createRealmWaterMaterial(ctx, textures);
  const mesh = new THREE.Mesh(merged, mat);
  mesh.receiveShadow = true;
  mesh.name = 'realm-water';
  mesh.onBeforeRender = syncWaterUniforms;
  ctx.scene.add(mesh);
  return mesh;
}

// ============================================================================
// 4. SIERRA TREES & DECEMBER PLANTING (delegated to ground-trees.js, +0 DC!)
// ============================================================================
export function createRealmTreesP2(ctx, textures, treesBuf) {
  const groundState = GROUND_STATE.get(ctx) || null;
  const extraTracker = [];
  const trees = createRealmTreesEnhanced(
    ctx,
    textures,
    treesBuf,
    (treeData) => {
      if (groundState) {
        stampTreeGroundAO(groundState, treeData);
        GROUND_STATE.delete(ctx);
      }
    },
    extraTracker,
  );
  if (groundState && extraTracker.length) {
    groundState.tracker.push(...extraTracker);
  }
  return trees;
}

// ============================================================================
// 5. DIRECTION C TIMBER-AND-COPPER CAMPUS LAMPS (2 instanced draw calls + M2 LAMPLIGHT)
// ============================================================================
const FOOT_KINDS = new Set(['footway', 'path', 'pedestrian', 'cycleway']);
const MAIN_KINDS = new Set(['primary', 'secondary', 'tertiary']);
const LAMP_POOL_R = 10.5;
const LAMP_RES = 1.5;
const LAMP_FRAC = { high: 1, medium: 0.65, low: 0.4 };
const LAMP_DRAW_R = { high: 420, medium: 330, low: 240 };

function simplifyRing(ring, tol) {
  if (ring.length < 80) return ring;
  const keep = new Uint8Array(ring.length);
  keep[0] = keep[ring.length - 1] = 1;
  const stack = [[0, ring.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, az] = ring[a], [bx, bz] = ring[b];
    const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz) || 1e-9;
    let m = -1, md = tol;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((ring[i][0] - ax) * dz - (ring[i][1] - az) * dx) / L;
      if (d > md) { md = d; m = i; }
    }
    if (m >= 0) { keep[m] = 1; stack.push([a, m], [m, b]); }
  }
  return ring.filter((_, i) => keep[i]);
}

const cellKey = (i, j) => (i + 4096) * 8192 + (j + 4096);

export function createRealmLampsP2(ctx, adoptedPoints = []) {
  const t0 = performance.now();
  const { world, heightAt } = ctx;
  const b = world.meta.bounds;

  const CELL = 40;
  const grid = new Map();
  const put = (ring0, kind) => {
    const ring = simplifyRing(ring0, 2.5);
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const [x, z] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const rec = { ring, x0, x1, z0, z1, kind };
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
      const k = cellKey(i, j); let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(rec);
    }
  };
  for (const bl of world.buildings) put(bl.fp, 'b');
  for (const a of world.areas) if (a.kind === 'water') put(a.ring, 'w');
  const blocked = (x, z) => {
    const a = grid.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!a) return false;
    for (const r of a) {
      if (x < r.x0 - 1 || x > r.x1 + 1 || z < r.z0 - 1 || z > r.z1 + 1) continue;
      if (inside(r.ring, x, z)) return true;
      if (r.kind === 'b' && (inside(r.ring, x + 0.9, z) || inside(r.ring, x - 0.9, z) || inside(r.ring, x, z + 0.9) || inside(r.ring, x, z - 0.9))) return true;
    }
    return false;
  };
  const campus = world.meta.campus;
  let cx0 = 1e9, cx1 = -1e9, cz0 = 1e9, cz1 = -1e9;
  if (campus) for (const [x, z] of campus) { cx0 = Math.min(cx0, x); cx1 = Math.max(cx1, x); cz0 = Math.min(cz0, z); cz1 = Math.max(cz1, z); }
  const inCampus = (x, z) => (campus ? x > cx0 && x < cx1 && z > cz0 && z < cz1 && inside(campus, x, z) : Math.abs(x) < 520 && z > -1080 && z < 970);

  const adopted = [...adoptedPoints];
  const lamps = [];
  const ded = new Map();
  const MIND = 13;
  const near = (x, z, d) => {
    const ci = Math.floor(x / d), cj = Math.floor(z / d);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
      const a = ded.get(cellKey(i, j)); if (a) for (const q of a) if (Math.hypot(q[0] - x, q[1] - z) < d) return true;
    }
    return false;
  };
  const surface = placementSurface(world);
  const add = (x, z, ax, az, tier) => {
    if (surface(x, z)) return;
    if (x < b.minX + 10 || x > b.maxX - 10 || z < b.minZ + 10 || z > b.maxZ - 10) return;
    if (blocked(x, z) || near(x, z, MIND)) return;
    for (const a of adopted) if (Math.hypot(a.x - x, a.z - z) < 8) return;
    const k = cellKey(Math.floor(x / MIND), Math.floor(z / MIND));
    let a = ded.get(k); if (!a) ded.set(k, a = []); a.push([x, z]);
    lamps.push({ x, z, ax, az, tier });
  };
  const walk = (pts, spacing, off, tier, seed, ok) => {
    let carry = spacing * (0.25 + 0.5 * hash2i(seed, 7));
    let n = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
      const L = Math.hypot(x1 - x0, z1 - z0);
      if (L < 1e-3) continue;
      const dx = (x1 - x0) / L, dz = (z1 - z0) / L;
      while (carry <= L) {
        const px = x0 + dx * carry, pz = z0 + dz * carry;
        const side = (n++ & 1) ? 1 : -1;
        const nx = -dz * side, nz = dx * side;
        if (ok(px, pz)) add(px + nx * off, pz + nz * off, -nx, -nz, tier);
        carry += spacing;
      }
      carry -= L;
    }
  };
  const roads = world.roads.filter((r) => !r.tunnel && !r.bridge && r.pts.length > 1);
  let seedN = 0;
  for (const r of roads) if (FOOT_KINDS.has(r.kind) && (r.w ?? 2) >= 2.2) walk(r.pts, 25, (r.w ?? 2.5) / 2 + 0.8, 0, seedN++, inCampus);
  for (const r of roads) if (MAIN_KINDS.has(r.kind)) walk(r.pts, 35, (r.w ?? 7) / 2 + 1.1, 1, seedN++, () => true);
  for (const r of roads) if (r.kind === 'residential' || (r.kind === 'service' && (r.w ?? 3) >= 4)) walk(r.pts, 42, (r.w ?? 5) / 2 + 1.0, 2, seedN++, r.kind === 'residential' ? () => true : inCampus);
  lamps.sort((p, q) => p.tier - q.tier);

  const colorGeo = (g, hex) => {
    const ng = g.index ? g.toNonIndexed() : g;
    if (ng.attributes.uv) ng.deleteAttribute('uv');
    const c = new THREE.Color(hex);
    const arr = new Float32Array(ng.attributes.position.count * 3);
    for (let i = 0; i < arr.length; i += 3) { arr[i] = c.r; arr[i + 1] = c.g; arr[i + 2] = c.b; }
    ng.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return ng;
  };
  const plinth = new THREE.BoxGeometry(0.46, 0.78, 0.46); plinth.translate(0, 0.39, 0);
  const collar = new THREE.BoxGeometry(0.54, 0.14, 0.54); collar.translate(0, 0.84, 0);
  const shaft = new THREE.BoxGeometry(0.19, 3.22, 0.19); shaft.translate(0, 2.48, 0);
  const arm = new THREE.BoxGeometry(0.95, 0.13, 0.14); arm.translate(0.42, 4.02, 0);
  const cap = new THREE.ConeGeometry(0.36, 0.24, 4); cap.rotateY(Math.PI * 0.25); cap.translate(0.84, 3.92, 0);
  const postGeo = mergeGeometries([
    colorGeo(plinth, 0x948c7e), colorGeo(collar, 0xaaa191),
    colorGeo(shaft, 0x4e321f), colorGeo(arm, 0x543722), colorGeo(cap, 0x4e8572),
  ]);
  plinth.dispose(); collar.dispose(); shaft.dispose(); arm.dispose(); cap.dispose();

  const head = new THREE.BoxGeometry(0.28, 0.44, 0.28); head.translate(0.84, 3.58, 0);
  const headGeo = head.index ? head.toNonIndexed() : head;
  if (headGeo.attributes.uv) headGeo.deleteAttribute('uv');

  const postMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.08 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xe6d4a8, roughness: 0.35, metalness: 0, emissive: 0xffb656, emissiveIntensity: 0 });

  const N = lamps.length;
  const posts = new THREE.InstancedMesh(postGeo, postMat, Math.max(1, N));
  const heads = new THREE.InstancedMesh(headGeo, headMat, Math.max(1, N));
  posts.name = 'realm-lamp-posts';
  heads.name = 'realm-lamp-heads';

  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s1 = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0), pv = new THREE.Vector3();
  const mats = new Float32Array(Math.max(1, N) * 16);
  const LX = new Float32Array(Math.max(1, N)), LZ = new Float32Array(Math.max(1, N));
  lamps.forEach((l, i) => {
    q.setFromAxisAngle(up, Math.atan2(-l.az, l.ax));
    pv.set(l.x, heightAt(l.x, l.z), l.z);
    m.compose(pv, q, s1);
    m.toArray(mats, i * 16);
    LX[i] = l.x; LZ[i] = l.z;
  });
  for (const mesh of [posts, heads]) {
    mesh.castShadow = false; mesh.receiveShadow = false; mesh.frustumCulled = false; mesh.count = 0;
    ctx.scene.add(mesh);
  }

  let drawR = LAMP_DRAW_R[ctx.quality] || LAMP_DRAW_R.medium, lastCX = 1e9, lastCZ = 1e9, drawn = 0, shown = N;
  function rebucket(cx, cz) {
    lastCX = cx; lastCZ = cz;
    const r2 = drawR * drawR, pa = posts.instanceMatrix.array, ha = heads.instanceMatrix.array;
    let k = 0;
    for (let i = 0; i < shown; i++) {
      const dx = LX[i] - cx, dz = LZ[i] - cz;
      if (dx * dx + dz * dz > r2) continue;
      const src = mats.subarray(i * 16, i * 16 + 16);
      pa.set(src, k * 16); ha.set(src, k * 16); k++;
    }
    drawn = k;
    posts.count = heads.count = k;
    posts.instanceMatrix.needsUpdate = heads.instanceMatrix.needsUpdate = true;
  }

  const W = Math.ceil((b.maxX - b.minX) / LAMP_RES), H = Math.ceil((b.maxZ - b.minZ) / LAMP_RES);
  const data = new Uint8Array(W * H);
  const tex = new THREE.DataTexture(data, W, H, THREE.RedFormat, THREE.UnsignedByteType);
  tex.unpackAlignment = 1;
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.flipY = false;
  LAMPLIGHT.map.value = tex;
  LAMPLIGHT.rect.value.set(b.minX, b.minZ, b.minX + W * LAMP_RES, b.minZ + H * LAMP_RES);

  function splat(acc, x, z, k) {
    const px = (x - b.minX) / LAMP_RES, pz = (z - b.minZ) / LAMP_RES, r = LAMP_POOL_R / LAMP_RES;
    const i0 = Math.max(0, Math.floor(px - r)), i1 = Math.min(W - 1, Math.ceil(px + r));
    const j0 = Math.max(0, Math.floor(pz - r)), j1 = Math.min(H - 1, Math.ceil(pz + r));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = Math.hypot(i + 0.5 - px, j + 0.5 - pz) / r;
      if (d >= 1) continue;
      const f = 1 - d;
      acc[j * W + i] += k * f * f * (3 - 2 * f);
    }
  }
  function paint() {
    const acc = new Float32Array(W * H);
    for (let i = 0; i < shown; i++) { const l = lamps[i]; splat(acc, l.x + l.ax * 0.8, l.z + l.az * 0.8, 0.95 + 0.1 * hash2i(i, 3)); }
    for (const a of adopted) splat(acc, a.x, a.z, 1.0);
    for (let i = 0; i < data.length; i++) { const v = acc[i]; data[i] = v >= 1 ? 255 : (v * 255) | 0; }
    tex.needsUpdate = true;
  }

  const camPos = () => ctx.camera?.position || ctx.getPlayer?.() || null;
  function applyQuality(qual) {
    shown = Math.max(0, Math.round(N * (LAMP_FRAC[qual] ?? 1)));
    drawR = LAMP_DRAW_R[qual] || LAMP_DRAW_R.medium;
    paint();
    const c = camPos(); if (c) rebucket(c.x, c.z); else rebucket(0, 0);
  }
  applyQuality(ctx.quality);
  const onQuality = (e) => applyQuality(e.detail?.quality ?? ctx.quality);
  ctx.events?.addEventListener?.('quality', onQuality);

  let last = -1;
  const api = {
    count: N + adopted.length,
    buildMs: Math.round(performance.now() - t0),
    shown: () => shown,
    drawn: () => drawn,
    adopted: adopted.length,
    update() {
      const n = ctx.nightFactor ? ctx.nightFactor() : NIGHT.value;
      NIGHT.value = n;
      const on = lampOn(n);
      if (Math.abs(on - last) > 0.004) { last = on; headMat.emissiveIntensity = on * 3.4; }
      const c = camPos();
      if (c) { const dx = c.x - lastCX, dz = c.z - lastCZ; if (dx * dx + dz * dz > 400) rebucket(c.x, c.z); }
    },
    dispose() {
      ctx.events?.removeEventListener?.('quality', onQuality);
      for (const mesh of [posts, heads]) { ctx.scene.remove(mesh); mesh.dispose(); }
      postGeo.dispose(); headGeo.dispose(); postMat.dispose(); headMat.dispose(); tex.dispose();
    },
  };
  heads.onBeforeRender = () => api.update();
  return api;
}

// ============================================================================
// 6. LIGHTWEIGHT CAMPUS-WIDE SIERRA TOWN PROPS (unchanged; lakeside benches left for lane L)
// ============================================================================
export function addSierraBannerPole(builder, x, y, z, rotY) {
  const P = SIERRA_PALETTE;
  builder.addBox(LAYER.STONE, x, y - 0.15, z, 0.50, 0.48, 0.50, 0xd4ccbe, rotY);
  builder.addCyl(LAYER.WOOD, x, y + 0.32, z, 0.08, 0.11, 5.2, 6, 0xdecbb5);
  builder.addCyl(LAYER.COPPER, x, y + 5.52, z, 0.04, 0.14, 0.35, 6, 0xd6ae54, { mode: MODE.METAL });
  const bx = x + Math.cos(rotY) * 0.50, bz = z - Math.sin(rotY) * 0.50;
  builder.addBox(LAYER.WOOD, bx, y + 5.05, bz, 1.12, 0.10, 0.10, 0xdecbb5, rotY);
  builder.addBox(LAYER.STONE, bx, y + 2.95, bz, 0.86, 2.08, 0.06, P.bannerMain, rotY, { mode: MODE.SOLID });
  builder.addBox(LAYER.STONE, bx, y + 3.02, bz, 0.88, 0.14, 0.08, P.bannerTrim, rotY, { mode: MODE.SOLID });
  builder.addBox(LAYER.STONE, bx, y + 4.78, bz, 0.88, 0.14, 0.08, P.bannerTrim, rotY, { mode: MODE.SOLID });
  builder.addBox(LAYER.STONE, bx, y + 3.84, bz, 0.30, 0.44, 0.09, P.bannerTrim, rotY, { mode: MODE.SOLID });
}

export function addSierraBench(builder, x, y, z, rotY) {
  const c = Math.cos(rotY), s = Math.sin(rotY);
  builder.addBox(LAYER.WOOD, x, y + 0.44, z, 1.85, 0.09, 0.52, 0xe2ceb8, rotY);
  builder.addBox(LAYER.WOOD, x - s * 0.22, y + 0.56, z - c * 0.22, 1.85, 0.44, 0.08, 0xdcc5ac, rotY);
  for (const u of [-0.74, 0.74]) {
    builder.addBox(LAYER.STONE, x + c * u, y - 0.04, z - s * u, 0.16, 0.48, 0.48, 0xd2cabd, rotY);
  }
}

export function addSierraMarketStall(builder, x, y, z, rotY) {
  const P = SIERRA_PALETTE;
  const c = Math.cos(rotY), s = Math.sin(rotY);
  const W = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
  builder.addBox(LAYER.WOOD, x, y - 0.1, z, 4.1, 0.96, 1.85, 0xdfc9b0, rotY);
  for (const lx of [-1.95, 1.95]) for (const lz of [-0.85, 0.85]) {
    const [px, pz] = W(lx, lz);
    builder.addBox(LAYER.WOOD, px, y, pz, 0.18, lz > 0 ? 2.55 : 3.0, 0.18, 0xdcc5ac, rotY);
  }
  for (let i = -2; i <= 2; i++) {
    const [ax, az] = W(i * 0.86, 0);
    builder.addBox(LAYER.STONE, ax, y + 2.72, az, 0.86, 0.16, 2.4, i % 2 === 0 ? P.awningA : P.awningB, rotY, { mode: MODE.SOLID });
  }
  const [b1x, b1z] = W(-1.15, 0.1);
  builder.addBox(LAYER.STONE, b1x, y + 0.88, b1z, 0.70, 0.34, 0.54, 0x8d4232, rotY + 0.2, { mode: MODE.SOLID });
  builder.addBox(LAYER.STONE, b1x, y + 1.22, b1z, 0.60, 0.22, 0.46, 0x2b4c73, rotY - 0.15, { mode: MODE.SOLID });
  const [b2x, b2z] = W(0.2, 0.0);
  builder.addBox(LAYER.STONE, b2x, y + 0.88, b2z, 0.92, 0.18, 0.60, 0xece1c8, rotY, { mode: MODE.SOLID });
  const [b3x, b3z] = W(1.2, 0.12);
  builder.addCyl(LAYER.STONE, b3x, y + 0.88, b3z, 0.15, 0.21, 0.42, 7, 0x8b6a4e, { mode: MODE.SOLID });
}

export function addSierraNoticeBoard(builder, x, y, z, rotY) {
  const c = Math.cos(rotY), s = Math.sin(rotY);
  builder.addBox(LAYER.WOOD, x, y, z, 1.85, 2.25, 0.18, 0xdcc5ac, rotY);
  builder.addBox(LAYER.WOOD, x, y + 1.02, z, 1.56, 1.02, 0.22, 0x7d583c, rotY);
  const pin = (u, dy, w, h, hex) => {
    builder.addBox(LAYER.STONE, x + u * c + 0.12 * s, y + dy, z - u * s + 0.12 * c, w, h, 0.04, hex, rotY, { mode: MODE.SOLID });
  };
  pin(-0.44, 1.46, 0.42, 0.44, 0xeae0c6);
  pin(0.06, 1.38, 0.46, 0.50, 0xdfc99e);
  pin(0.50, 1.50, 0.36, 0.38, 0xcad6dc);
  builder.addBox(LAYER.COPPER, x, y + 2.20, z, 2.15, 0.28, 0.68, 0xd8eee5, rotY, { mode: MODE.METAL });
}

export function addCalmHitchedHorse(builder, x, y, z, rotY) {
  const P = SIERRA_PALETTE;
  const c = Math.cos(rotY), s = Math.sin(rotY);
  const W = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];

  const [h1x, h1z] = W(-1.45, 1.35);
  const [h2x, h2z] = W(1.45, 1.35);
  builder.addBox(LAYER.WOOD, h1x, y - 0.15, h1z, 0.20, 1.30, 0.20, 0xdfc8ae, rotY);
  builder.addBox(LAYER.WOOD, h2x, y - 0.15, h2z, 0.20, 1.30, 0.20, 0xdfc8ae, rotY);
  const [hmX, hmZ] = W(0, 1.35);
  builder.addBox(LAYER.WOOD, hmX, y + 1.00, hmZ, 3.2, 0.14, 0.14, 0xe6d2bc, rotY);
  const [trX, trZ] = W(2.0, 1.35);
  builder.addBox(LAYER.WOOD, trX, y - 0.05, trZ, 1.22, 0.56, 0.66, 0xd6be9e, rotY);
  builder.addBox(LAYER.STONE, trX, y + 0.48, trZ, 1.02, 0.06, 0.46, P.water, rotY, { mode: MODE.SOLID });

  const coat = P.horseCoat, mane = P.horseMane, saddle = P.saddle;
  builder.addBox(LAYER.STONE, x, y + 0.96, z, 0.66, 0.64, 1.48, coat, rotY, { mode: MODE.SOLID });
  builder.addBox(LAYER.STONE, x, y + 1.18, z - 0.04, 0.72, 0.46, 0.72, saddle, rotY, { mode: MODE.SOLID });
  builder.addBox(LAYER.WOOD, x, y + 1.56, z - 0.04, 0.54, 0.18, 0.54, 0x6b4326, rotY);
  for (const lx of [-0.22, 0.22]) for (const lz of [-0.54, 0.54]) {
    const [px, pz] = W(lx, lz);
    builder.addBox(LAYER.STONE, px, y + 0.14, pz, 0.15, 0.88, 0.16, coat, rotY, { mode: MODE.SOLID });
    builder.addBox(LAYER.STONE, px, y - 0.04, pz, 0.17, 0.18, 0.18, mane, rotY, { mode: MODE.SOLID });
  }
  const [nx, nz] = W(0, 0.72);
  builder.addBox(LAYER.STONE, nx, y + 1.36, nz, 0.34, 0.66, 0.40, coat, rotY, { mode: MODE.SOLID });
  const [mnx, mnz] = W(0, 0.52);
  builder.addBox(LAYER.STONE, mnx, y + 1.44, mnz, 0.12, 0.64, 0.18, mane, rotY, { mode: MODE.SOLID });
  const [hx, hz] = W(0, 0.96);
  builder.addBox(LAYER.STONE, hx, y + 1.84, hz, 0.28, 0.28, 0.56, coat, rotY, { mode: MODE.SOLID });
  const [tx, tz] = W(0, -0.84);
  builder.addBox(LAYER.STONE, tx, y + 0.72, tz, 0.14, 0.78, 0.18, mane, rotY, { mode: MODE.SOLID });
}

export function addRealmPropsToBuilder(ctx, builder) {
  const startTris = builder.triangleCount;
  const place = (fn, x, z, rot) => fn(builder, x, groundY(ctx, x, z, 0), z, rot);

  place(addSierraBannerPole, -28, -112, 0.4);
  place(addSierraBannerPole, 8, -118, -0.4);
  place(addSierraNoticeBoard, -16, -124, 0.15);
  place(addSierraBench, -22, -96, 1.2);
  place(addSierraBench, 10, -104, -1.8);
  place(addSierraMarketStall, -34, -135, 0.3);

  place(addSierraBannerPole, -138, -210, 0.7);
  place(addSierraBannerPole, -126, -226, 0.7);
  place(addSierraNoticeBoard, -132, -198, 0.8);

  place(addSierraNoticeBoard, 67.4, 490.5, -0.3);
  place(addSierraMarketStall, 56.2, 497, 1.38);

  place(addSierraBench, 44, -670, 0.2);
  place(addSierraNoticeBoard, 52, -676, -0.3);

  place(addSierraBannerPole, -126, 445, 0.0);
  place(addSierraBench, -120, 452, 1.5);
  place(addSierraBench, -122, 428, -1.5);

  return builder.triangleCount - startTris;
}

export function createRealmPropsP2(ctx, archMat) {
  const builder = new RealmP2Builder('realm-campus-props');
  addRealmPropsToBuilder(ctx, builder);
  const mesh = builder.buildMesh(archMat, { castShadow: true, receiveShadow: true });
  if (mesh) ctx.scene.add(mesh);
  return mesh;
}
