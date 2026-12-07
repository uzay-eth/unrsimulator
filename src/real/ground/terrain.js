import { realAssetDirectory } from '../core/asset-path.js';
// Realistic terrain: USGS 3DEP height grid + USDA NAIP public-domain aerials (campus, Reno,
// Truckee Meadows valley) + multi-layer PBR splatting (lawn, dirt/dry verge, gravel/cobble)
// with fBM edge blending, dual-scale anti-tiling, tree drip-line AO, and night lamp pools.
import * as THREE from 'three';
import { NIGHT, LAMPLIGHT } from '../../world/night.js';
import { getGroundMaterial, watchMaterialMaps, enqueueTieredTexture, TILE_METERS } from './materials.js';

const NEAR_CELLS = 200; // 400 m at 2 m resolution
const REBUILD_DIST = 48;

// Exact NAIP world rectangles matching src/real/ground/scripts/fetch-naip.mjs
const RENO_RECT = { minX: -4800, maxX: 4800, minZ: -4800, maxZ: 4800 };
const VALLEY_RECT = { minX: -24000, maxX: 24000, minZ: -24000, maxZ: 24000 };

function gridGeometry(nx, nz, x0, z0, cell, heightAt, uvOf, skirt) {
  const vx = nx + 1, vz = nz + 1;
  const nSk = skirt ? 2 * (vx + vz) : 0;
  const pos = new Float32Array((vx * vz + nSk * 2) * 3);
  const uv = new Float32Array((vx * vz + nSk * 2) * 2);
  const hgt = new Float32Array(vx * vz);
  for (let j = 0; j < vz; j++) {
    for (let i = 0; i < vx; i++) {
      const x = x0 + i * cell, z = z0 + j * cell, k = j * vx + i;
      const y = heightAt(x, z);
      hgt[k] = y;
      pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
      const t = uvOf(x, z);
      uv[k * 2] = t[0]; uv[k * 2 + 1] = t[1];
    }
  }
  const idx = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * vx + i, b = a + 1, c = a + vx, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  if (skirt) {
    const ring = [];
    for (let i = 0; i < vx; i++) ring.push(i);
    for (let j = 1; j < vz; j++) ring.push(j * vx + nx);
    for (let i = nx - 1; i >= 0; i--) ring.push(nz * vx + i);
    for (let j = nz - 1; j > 0; j--) ring.push(j * vx);
    const base = vx * vz, n = ring.length;
    for (let r = 0; r < n; r++) {
      const k = ring[r], s = base + r;
      pos[s * 3] = pos[k * 3]; pos[s * 3 + 1] = pos[k * 3 + 1] - skirt; pos[s * 3 + 2] = pos[k * 3 + 2];
      uv[s * 2] = uv[k * 2]; uv[s * 2 + 1] = uv[k * 2 + 1];
    }
    for (let r = 0; r < n; r++) {
      const k0 = ring[r], k1 = ring[(r + 1) % n], s0 = base + r, s1 = base + ((r + 1) % n);
      idx.push(k0, s0, k1, k1, s0, s1, k0, k1, s0, k1, s1, s0);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);

  const nrm = new Float32Array(pos.length);
  for (let j = 0; j < vz; j++) {
    for (let i = 0; i < vx; i++) {
      const k = j * vx + i;
      const hl = hgt[j * vx + Math.max(0, i - 1)], hr = hgt[j * vx + Math.min(nx, i + 1)];
      const hu = hgt[Math.max(0, j - 1) * vx + i], hd = hgt[Math.min(nz, j + 1) * vx + i];
      const dx = (hr - hl) / ((Math.min(nx, i + 1) - Math.max(0, i - 1)) * cell);
      const dz = (hd - hu) / ((Math.min(nz, j + 1) - Math.max(0, j - 1)) * cell);
      const l = Math.hypot(dx, 1, dz);
      nrm[k * 3] = -dx / l; nrm[k * 3 + 1] = 1 / l; nrm[k * 3 + 2] = -dz / l;
    }
  }
  for (let s = vx * vz; s < pos.length / 3; s++) nrm[s * 3 + 1] = 1;
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return geo;
}

// Fast painted base color texture shown strictly before NAIP WebP streams in on Play
function buildPreNaipCanvas(world, rect, W, H) {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const tx = (x) => ((x - rect.minX) / (rect.maxX - rect.minX)) * W;
  const tz = (z) => ((z - rect.minZ) / (rect.maxZ - rect.minZ)) * H;
  g.fillStyle = '#9c8f78';
  g.fillRect(0, 0, W, H);
  const poly = (a) => {
    const r = a.ring || a.fp;
    if (!r || r.length < 3) return;
    g.beginPath();
    g.moveTo(tx(r[0][0]), tz(r[0][1]));
    for (let i = 1; i < r.length; i++) g.lineTo(tx(r[i][0]), tz(r[i][1]));
    g.closePath();
    for (const h of a.holes || []) {
      g.moveTo(tx(h[0][0]), tz(h[0][1]));
      for (let i = 1; i < h.length; i++) g.lineTo(tx(h[i][0]), tz(h[i][1]));
      g.closePath();
    }
    g.fill('evenodd');
  };
  const cols = {
    scrub: '#8a866b', wood: '#536243', cemetery: '#667a48', lawn: '#5f7b42', garden: '#677a47',
    playground: '#9b876d', construction: '#9c8a72', paved: '#b3a799', parking: '#5b5957',
    pitch: '#567a3e', track: '#8f5243', water: '#2a4a52',
  };
  for (const a of world.areas) {
    if (!cols[a.kind]) continue;
    g.fillStyle = cols[a.kind];
    poly(a);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

// Bake world-space RGBA splat weight map over the campus+Reno box [-1150..1150, -1600..1600].
// R = maintained lawn/turf weight, G = dirt/verge/planting bed weight,
// B = gravel/cobble/shore weight, A = ground AO (1.0 open sun, lower under building aprons & water shore)
function buildSplatMap(world, rect, quality) {
  const scale = quality === 'high' ? 1.0 : quality === 'medium' ? 0.75 : 0.5;
  const W = Math.round(1150 * scale);
  const H = Math.round(1600 * scale);
  const sx = W / (rect.maxX - rect.minX);
  const sz = H / (rect.maxZ - rect.minZ);
  const tx = (x) => (x - rect.minX) * sx;
  const tz = (z) => (z - rect.minZ) * sz;

  const makeLayer = (fill = 0) => {
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d', { willReadFrequently: true });
    if (fill > 0) {
      const v = Math.round(fill * 255);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(0, 0, W, H);
    } else {
      g.fillStyle = '#000';
      g.fillRect(0, 0, W, H);
    }
    return { cv, g };
  };

  const lawnC = makeLayer(0);
  const dirtC = makeLayer(0);
  const gravC = makeLayer(0);
  const aoC = makeLayer(1);

  const trace = (g, ring) => {
    if (!ring || ring.length < 3) return;
    g.moveTo(tx(ring[0][0]), tz(ring[0][1]));
    for (let i = 1; i < ring.length; i++) g.lineTo(tx(ring[i][0]), tz(ring[i][1]));
    g.closePath();
  };
  const fillPoly = (g, a) => {
    g.beginPath();
    trace(g, a.ring || a.fp);
    for (const h of a.holes || []) trace(g, h);
    g.fill('evenodd');
  };
  const strokePoly = (g, ring, widthM) => {
    if (!ring || ring.length < 2) return;
    g.lineWidth = Math.max(1, widthM * sx);
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.beginPath();
    trace(g, ring);
    g.stroke();
  };
  const strokeLine = (g, pts, widthM) => {
    if (!pts || pts.length < 2) return;
    g.lineWidth = Math.max(1, widthM * sx);
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(tx(pts[0][0]), tz(pts[0][1]));
    for (let i = 1; i < pts.length; i++) g.lineTo(tx(pts[i][0]), tz(pts[i][1]));
    g.stroke();
  };

  // Softly boost maintained campus turf within campus grounds so verges around campus paths read alive
  if (world.meta.campus) {
    lawnC.g.fillStyle = 'rgba(255,255,255,0.42)';
    fillPoly(lawnC.g, { ring: world.meta.campus });
    // Soft feather on campus border so there is NO hard boundary line!
    lawnC.g.strokeStyle = 'rgba(255,255,255,0.16)';
    strokePoly(lawnC.g, world.meta.campus, 28);
    dirtC.g.fillStyle = 'rgba(255,255,255,0.18)';
    fillPoly(dirtC.g, { ring: world.meta.campus });
  }

  // OSM areas -> physically grounded material weights
  for (const a of world.areas) {
    if (a.kind === 'lawn' || a.kind === 'cemetery' || a.kind === 'pitch') {
      // Full lawn core with organic worn-earth & thin-grass verge collar along edges!
      lawnC.g.fillStyle = 'rgba(255,255,255,0.96)';
      fillPoly(lawnC.g, a);
      dirtC.g.strokeStyle = 'rgba(255,255,255,0.78)';
      strokePoly(dirtC.g, a.ring, 3.4);
      aoC.g.strokeStyle = 'rgba(0,0,0,0.16)';
      strokePoly(aoC.g, a.ring, 2.2);
      // The Quad's concrete perimeter walks sit inside w354410223's border -> paint organic worn turf edge beside them
      if (a.id === 'w354410223') {
        dirtC.g.strokeStyle = 'rgba(255,255,255,0.68)';
        strokePoly(dirtC.g, a.ring, 10.5);
        aoC.g.strokeStyle = 'rgba(0,0,0,0.20)';
        strokePoly(aoC.g, a.ring, 9.0);
      }
    } else if (a.kind === 'garden') {
      // Planting beds: rich dark soil/mulch + gravel edge + lawn surround
      dirtC.g.fillStyle = 'rgba(255,255,255,0.92)';
      fillPoly(dirtC.g, a);
      gravC.g.strokeStyle = 'rgba(255,255,255,0.45)';
      strokePoly(gravC.g, a.ring, 1.4);
      lawnC.g.fillStyle = 'rgba(0,0,0,0.72)';
      fillPoly(lawnC.g, a);
    } else if (a.kind === 'wood') {
      lawnC.g.fillStyle = 'rgba(255,255,255,0.46)';
      fillPoly(lawnC.g, a);
      dirtC.g.fillStyle = 'rgba(255,255,255,0.76)';
      fillPoly(dirtC.g, a);
      aoC.g.fillStyle = 'rgba(0,0,0,0.28)';
      fillPoly(aoC.g, a);
    } else if (a.kind === 'scrub' || a.kind === 'construction' || a.kind === 'playground') {
      dirtC.g.fillStyle = 'rgba(255,255,255,0.85)';
      fillPoly(dirtC.g, a);
      gravC.g.fillStyle = 'rgba(255,255,255,0.28)';
      fillPoly(gravC.g, a);
      lawnC.g.fillStyle = 'rgba(0,0,0,0.88)';
      fillPoly(lawnC.g, a);
    } else if (a.kind === 'paved' || a.kind === 'parking' || a.kind === 'track') {
      // Clear grass underneath paved plazas and lots, add organic worn dirt/verge apron along borders
      lawnC.g.fillStyle = '#000';
      fillPoly(lawnC.g, a);
      gravC.g.fillStyle = 'rgba(255,255,255,0.45)';
      fillPoly(gravC.g, a);
      dirtC.g.strokeStyle = 'rgba(255,255,255,0.78)';
      strokePoly(dirtC.g, a.ring, 3.6);
      aoC.g.strokeStyle = 'rgba(0,0,0,0.22)';
      strokePoly(aoC.g, a.ring, 2.4);
    } else if (a.kind === 'water') {
      // Soft river-cobble / pebble shore apron around Manzanita Lake & ponds
      lawnC.g.fillStyle = '#000';
      fillPoly(lawnC.g, a);
      gravC.g.fillStyle = 'rgba(255,255,255,0.92)';
      fillPoly(gravC.g, a);
      gravC.g.strokeStyle = 'rgba(255,255,255,0.85)';
      strokePoly(gravC.g, a.ring, 5.5);
      dirtC.g.strokeStyle = 'rgba(255,255,255,0.58)';
      strokePoly(dirtC.g, a.ring, 7.8);
      // Darken wet cobble band right along the waterline
      aoC.g.fillStyle = 'rgba(0,0,0,0.48)';
      fillPoly(aoC.g, a);
      aoC.g.strokeStyle = 'rgba(0,0,0,0.34)';
      strokePoly(aoC.g, a.ring, 3.2);
    }
  }

  // Organic worn grass-to-dirt verge transition + crisp contact AO along campus sidewalks & road curbs!
  for (const r of world.roads) {
    if (r.tunnel || r.bridge) continue;
    const w = r.w || 3;
    const isFoot = r.kind === 'footway' || r.kind === 'path' || r.kind === 'pedestrian' || r.kind === 'cycleway';
    if (isFoot) {
      // Distinct worn earth & thinned turf edge + crisp dark contact shadow where walk meets lawn
      dirtC.g.strokeStyle = 'rgba(255,255,255,0.88)';
      strokeLine(dirtC.g, r.pts, w + 2.6);
      aoC.g.strokeStyle = 'rgba(0,0,0,0.40)';
      strokeLine(aoC.g, r.pts, w + 1.1);
      lawnC.g.strokeStyle = 'rgba(0,0,0,0.72)';
      strokeLine(lawnC.g, r.pts, w + 0.5);
    } else if (r.kind === 'track') {
      dirtC.g.strokeStyle = 'rgba(255,255,255,0.90)';
      strokeLine(dirtC.g, r.pts, w + 1.6);
      lawnC.g.strokeStyle = 'rgba(0,0,0,0.85)';
      strokeLine(lawnC.g, r.pts, w + 0.8);
    } else {
      // Vehicular streets: strip grass under asphalt and paint natural verge/gutter edge
      dirtC.g.strokeStyle = 'rgba(255,255,255,0.78)';
      strokeLine(dirtC.g, r.pts, w + 3.4);
      aoC.g.strokeStyle = 'rgba(0,0,0,0.34)';
      strokeLine(aoC.g, r.pts, w + 1.4);
      lawnC.g.strokeStyle = 'rgba(0,0,0,0.94)';
      strokeLine(lawnC.g, r.pts, w + 0.8);
    }
  }

  // Building gravel/concrete foundation skirt + soft contact AO shadow around walls
  for (const bl of world.buildings) {
    gravC.g.strokeStyle = 'rgba(255,255,255,0.72)';
    strokePoly(gravC.g, bl.fp, 2.4);
    lawnC.g.fillStyle = '#000';
    fillPoly(lawnC.g, bl);
    aoC.g.strokeStyle = 'rgba(0,0,0,0.32)';
    strokePoly(aoC.g, bl.fp, 2.0);
  }

  // Pack the 4 single-channel canvases into one RGBA DataTexture
  const dL = lawnC.g.getImageData(0, 0, W, H).data;
  const dD = dirtC.g.getImageData(0, 0, W, H).data;
  const dG = gravC.g.getImageData(0, 0, W, H).data;
  const dA = aoC.g.getImageData(0, 0, W, H).data;
  const packed = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    packed[i * 4] = dL[i * 4];
    packed[i * 4 + 1] = dD[i * 4];
    packed[i * 4 + 2] = dG[i * 4];
    packed[i * 4 + 3] = dA[i * 4];
  }
  const tex = new THREE.DataTexture(packed, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.flipY = false;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return { tex, packed, W, H, rect };
}

// Stamp deep lidar tree drip-line AO & trunk-base mulch/leaf-litter soil ring into the splat map!
export function stampTreeDripAO(splat, trees) {
  if (!splat || !trees) return;
  const { tex, packed, W, H, rect } = splat;
  const { X, Z, R, T } = trees;
  const sx = W / (rect.maxX - rect.minX);
  const sz = H / (rect.maxZ - rect.minZ);
  for (let i = 0; i < X.length; i++) {
    const x = X[i], z = Z[i];
    if (x < rect.minX || x > rect.maxX || z < rect.minZ || z > rect.maxZ) continue;
    const rad = Math.max(2.2, Math.min(10.5, R[i] * 1.18));
    const px = (x - rect.minX) * sx, pz = (z - rect.minZ) * sz;
    const rpx = rad * sx;
    const i0 = Math.max(0, Math.floor(px - rpx)), i1 = Math.min(W - 1, Math.ceil(px + rpx));
    const j0 = Math.max(0, Math.floor(pz - rpx)), j1 = Math.min(H - 1, Math.ceil(pz + rpx));
    for (let j = j0; j <= j1; j++) {
      for (let ii = i0; ii <= i1; ii++) {
        const d = Math.hypot(ii + 0.5 - px, j + 0.5 - pz) / (rpx || 1);
        if (d >= 1) continue;
        const f = (1 - d) * (1 - d);
        const idx = (j * W + ii) * 4;
        // Rich canopy drip-line darkening in A channel (anchors trees cleanly into the lawn!)
        const ao = packed[idx + 3] / 255;
        packed[idx + 3] = Math.max(72, Math.round(ao * (1 - f * 0.44) * 255));
        // Earthy mulch / leaf-litter / root-zone thinning right around tree trunks (inner 46%)
        if (T[i] !== 2 && d < 0.46) {
          const df = 1 - d / 0.46;
          const df2 = df * df;
          packed[idx + 1] = Math.min(255, Math.round(packed[idx + 1] + df * 160));
          packed[idx] = Math.round(packed[idx] * (1 - df2 * 0.62));
        }
      }
    }
  }
  tex.needsUpdate = true;
}

// 1x1 neutral fallback DataTextures for splat uniforms before T1 maps arrive
function makeFlatTex(r, g, b, srgb = true) {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1, THREE.RGBAFormat);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

// Patch MeshStandardMaterial for real PBR terrain splatting + NAIP underlayer + lamp pools
function createRealTerrainMaterial(sharedUniforms, discardInside = null, keySuffix = '') {
  const mat = new THREE.MeshStandardMaterial({
    map: sharedUniforms.uBaseMap.value,
    roughness: 0.92,
    metalness: 0.0,
  });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sharedUniforms);
    if (discardInside) shader.uniforms.uDiscard = discardInside;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;\nvarying vec3 vWorldNrm;')
      .replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWorldNrm = normalize(mat3(modelMatrix) * objectNormal);'
      );

    let head = `#include <common>
varying vec3 vWorldPos;
varying vec3 vWorldNrm;
uniform sampler2D uSplatMap;
uniform vec4 uBoxRect;
uniform sampler2D uLawnMap;
uniform sampler2D uLawnNorm;
uniform vec2 uLawnNrmScale;
uniform sampler2D uDirtMap;
uniform sampler2D uDirtNorm;
uniform vec2 uDirtNrmScale;
uniform sampler2D uGravelMap;
uniform vec3 uTileInv;
uniform float uHasNaip;
uniform sampler2D uLampMap;
uniform vec4 uLampRect;
uniform float uLampNight;
${discardInside ? 'uniform vec4 uDiscard;\n' : ''}
float gHash(vec2 p){ p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
float gNoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), f.x),
             mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float gFbm(vec2 p){
  return gNoise(p) * 0.55 + gNoise(p * 2.13 + 7.4) * 0.30 + gNoise(p * 4.71 - 3.2) * 0.15;
}
// Dual-scale rotated anti-tiling sample (preserves crisp near-camera blade/grain micro-detail!)
vec3 sampleAntiTile(sampler2D tex, vec2 wp, float invTile, float macro) {
  vec2 uv1 = wp * invTile;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  vec2 uv2 = (rot * wp) * (invTile * 0.33) + vec2(0.37, 0.71);
  vec3 c1 = texture2D(tex, uv1).rgb;
  vec3 c2 = texture2D(tex, uv2).rgb;
  return mix(c1, c2, 0.16 + 0.12 * macro);
}
vec3 decodeNrm(sampler2D tex, vec2 uv) {
  return texture2D(tex, uv).xyz * 2.0 - 1.0;
}
// Gentle atmospheric dehaze on USDA NAIP orthoimagery so it matches ground-level PBR contrast
vec3 dehazeNaip(vec3 c) {
  vec3 d = max(vec3(0.0), (c - vec3(0.022, 0.024, 0.028)) * 1.08);
  float l = dot(d, vec3(0.299, 0.587, 0.114));
  return clamp(mix(vec3(l), d, 1.14), 0.0, 1.0);
}
`;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', head)
      .replace(
        '#include <map_fragment>',
        `${discardInside ? 'if (vWorldPos.x > uDiscard.x && vWorldPos.x < uDiscard.z && vWorldPos.z > uDiscard.y && vWorldPos.z < uDiscard.w) discard;\n' : ''}
{
  vec2 boxUv = clamp((vWorldPos.xz - uBoxRect.xy) / (uBoxRect.zw - uBoxRect.xy), 0.0, 1.0);
  vec3 naipCol = texture2D(map, boxUv).rgb;
  if (uHasNaip > 0.5) naipCol = dehazeNaip(naipCol);

  vec4 splat = texture2D(uSplatMap, boxUv);
  float nMacro  = gFbm(vWorldPos.xz * 0.028);
  float nMacro2 = gFbm(vWorldPos.xz * 0.072 + vec2(19.4, -13.7));
  float nMed    = gFbm(vWorldPos.xz * 0.24 + vec2(-5.2, 8.1));
  float nFine   = gNoise(vWorldPos.xz * 1.65);
  float nMicro  = gNoise(vWorldPos.xz * 4.8) * 0.6 + gNoise(vWorldPos.xz * 11.5) * 0.4;
  float camDist = length(cameraPosition - vWorldPos);

  // Fade local detail smoothly at box edges & far distance so campus melts into real Reno NAIP!
  vec2 edgeD = min(vWorldPos.xz - uBoxRect.xy, uBoxRect.zw - vWorldPos.xz);
  float edgeFade = smoothstep(8.0, 110.0, min(edgeD.x, edgeD.y));
  float distFade = 1.0 - smoothstep(130.0, 420.0, camDist);
  float nearCrisp = 1.0 - smoothstep(32.0, 110.0, camDist);
  float bladeFade = 1.0 - smoothstep(16.0, 48.0, camDist);
  float detailStrength = edgeFade * distFade;

  // Noise-modulated organic edge blending (zero ruler-cut borders!)
  float edgeWarp = (nMed - 0.5) * 0.44 + (nFine - 0.5) * 0.18;
  float wLawn = smoothstep(0.12, 0.58, splat.r + edgeWarp);
  float wDirt = smoothstep(0.14, 0.62, splat.g - edgeWarp * 0.72);
  float wGrav = smoothstep(0.18, 0.66, splat.b + edgeWarp * 0.6);

  // Sample PBR ground layers with anti-tiling + dedicated crisp near-field detail layer (0-32 m)
  vec3 cLawnBase = sampleAntiTile(uLawnMap, vWorldPos.xz, uTileInv.x, nMacro);
  // Crisp high-frequency near-field photographed detail overlay (prevents flat green blur at 5-30 m grazing angles!)
  vec3 cLawnHi = texture2D(uLawnMap, vWorldPos.xz * (uTileInv.x * 2.35) + vec2(0.17, 0.43)).rgb;
  float hiLuma = dot(cLawnHi, vec3(0.299, 0.587, 0.114));
  float baseLuma = max(0.06, dot(cLawnBase, vec3(0.299, 0.587, 0.114)));
  float hiDetail = clamp(hiLuma / baseLuma, 0.65, 1.42);
  vec3 cLawn = cLawnBase * mix(1.0, hiDetail, 0.58 * nearCrisp);

  // Bold 3-scale organic campus lawn (strong sunlit golden-olive vs deep lush cool-emerald patches,
  // clover/thatch pockets, dry Nevada straw streaks, crisp blade stipple — never flat green within 30 m!)
  float mow = sin(vWorldPos.x * 0.42 + vWorldPos.z * 0.09) * 0.042 * smoothstep(0.55, 0.92, splat.r);
  vec3 lushTone = vec3(0.62, 0.88, 0.56);
  vec3 warmTone = vec3(1.32, 1.18, 0.66);
  float patchMix = smoothstep(0.18, 0.82, nMacro * 0.56 + nMacro2 * 0.44);
  vec3 lawnTint = mix(lushTone, warmTone, patchMix);
  float clumpStipple = (nFine - 0.5) * (0.24 * nearCrisp) + (nMicro - 0.5) * (0.34 * bladeFade);
  float blotch = 0.72 + nMed * 0.44 + clumpStipple + mow;
  cLawn *= lawnTint * blotch;
  // Sun-warmed dry golden-straw thatch patches breaking up large sunlit lawns (0-45 m read!)
  float dryPatch = smoothstep(0.56, 0.86, nMacro2 * 0.54 + nMed * 0.46) * smoothstep(0.50, 0.88, splat.a);
  vec3 dryStraw = vec3(0.42, 0.36, 0.19) * (0.85 + nFine * 0.30);
  cLawn = mix(cLawn, dryStraw, dryPatch * 0.36);

  vec3 cDirt = sampleAntiTile(uDirtMap, vWorldPos.xz, uTileInv.y, nMacro) * (0.80 + nMed * 0.36 + (nMicro - 0.5) * 0.18);
  vec3 cGrav = sampleAntiTile(uGravelMap, vWorldPos.xz, uTileInv.z, nMacro) * (0.84 + nFine * 0.28);

  // Worn earth & thinned olive-tan grass verge along every walkway, road, plaza border, and tree base!
  float vergeWear = smoothstep(0.16, 0.72, splat.g + (nMed - 0.5) * 0.50 + (nFine - 0.5) * 0.24);
  vec3 cWornEdge = mix(cLawn * vec3(1.12, 0.95, 0.64), cDirt * 0.92, smoothstep(0.22, 0.80, vergeWear));
  vec3 cLawnGrounded = mix(cLawn, cWornEdge, vergeWear * 0.90);

  // Blend PBR surface detail over USDA NAIP aerial base
  vec3 surf = naipCol;
  // Crisp micro-grain over off-campus Reno NAIP so ground never reads muddy up close
  float microGrain = 0.87 + nFine * 0.17 + nMicro * 0.10;
  surf = mix(surf, surf * microGrain, 0.65 * distFade);
  // Layer dirt/earth, gravel/cobble, and mottled lawn in natural order (crisp PBR within 0-45 m, NAIP owns far!)
  surf = mix(surf, mix(cDirt, naipCol * 1.04, 0.12 * (1.0 - nearCrisp * 0.7)), wDirt * 0.90 * detailStrength);
  surf = mix(surf, mix(cGrav, naipCol * 1.04, 0.14 * (1.0 - nearCrisp * 0.7)), wGrav * 0.86 * detailStrength);
  surf = mix(surf, cLawnGrounded, wLawn * (0.88 + 0.10 * nearCrisp) * detailStrength);
  // Gently tie lawn back to real USDA NAIP macro sun/shade variation
  float naipLuma = dot(naipCol, vec3(0.299, 0.587, 0.114));
  vec3 naipMod = clamp(naipCol / max(vec3(0.14), vec3(naipLuma)), 0.78, 1.24) * clamp(0.76 + naipLuma * 0.68, 0.76, 1.20);
  surf = mix(surf, surf * naipMod, 0.20 * wLawn * detailStrength);

  // Deep tree drip-line, path-edge & foundation contact AO baked in splat.a (with cool canopy shade tint!)
  float groundAo = mix(1.0, 0.30 + 0.70 * splat.a, 0.96 * edgeFade);
  vec3 shadeTint = mix(vec3(0.74, 0.85, 0.76), vec3(1.0), smoothstep(0.40, 0.92, splat.a));
  diffuseColor.rgb *= surf * groundAo * shadeTint;
}`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  float camDistN = length(cameraPosition - vWorldPos);
  float nFade = 1.0 - smoothstep(38.0, 125.0, camDistN);
  if (nFade > 0.01) {
    vec2 boxUvN = clamp((vWorldPos.xz - uBoxRect.xy) / (uBoxRect.zw - uBoxRect.xy), 0.0, 1.0);
    vec4 spN = texture2D(uSplatMap, boxUvN);
    vec3 tnLawn = decodeNrm(uLawnNorm, vWorldPos.xz * uTileInv.x);
    vec3 tnLawnHi = decodeNrm(uLawnNorm, vWorldPos.xz * (uTileInv.x * 2.35) + vec2(0.17, 0.43));
    vec3 tnDirt = decodeNrm(uDirtNorm, vWorldPos.xz * uTileInv.y);
    tnLawn.xy *= uLawnNrmScale;
    tnLawnHi.xy *= uLawnNrmScale;
    tnDirt.xy *= uDirtNrmScale;
    vec3 tnGrass = normalize(vec3(tnLawn.xy * 0.62 + tnLawnHi.xy * 0.52, max(0.001, tnLawn.z * 0.62 + tnLawnHi.z * 0.52)));
    vec3 tnDirtN = normalize(vec3(tnDirt.xy, max(0.001, tnDirt.z)));
    vec3 tn = normalize(mix(tnDirtN, tnGrass, smoothstep(0.2, 0.7, spN.r)));
    // Convert world-XZ tangent normal to view-space perturbation on gently sloped ground
    vec3 wPerturb = normalize(vWorldNrm + vec3(tn.x, 0.0, -tn.y) * (0.78 * nFade));
    vec3 vPerturb = normalize((viewMatrix * vec4(wPerturb, 0.0)).xyz);
    normal = normalize(mix(normal, vPerturb, 0.86 * nFade));
  }
}`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
{
  vec2 boxUvR = clamp((vWorldPos.xz - uBoxRect.xy) / (uBoxRect.zw - uBoxRect.xy), 0.0, 1.0);
  float nR = gNoise(vWorldPos.xz * 0.28);
  vec4 spR = texture2D(uSplatMap, boxUvR);
  // Dampen roughness slightly near shoreline water (low ao + high gravel)
  float wetShore = smoothstep(0.65, 0.92, spR.b) * (1.0 - smoothstep(0.55, 0.75, spR.a));
  roughnessFactor = clamp(0.88 + (nR - 0.5) * 0.12 - wetShore * 0.35, 0.35, 0.98);
}`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  vec2 luv = (vWorldPos.xz - uLampRect.xy) / (uLampRect.zw - uLampRect.xy);
  float inb = step(0.0, luv.x) * step(luv.x, 1.0) * step(0.0, luv.y) * step(luv.y, 1.0);
  float pool = texture2D(uLampMap, luv).r * inb;
  float on = smoothstep(0.12, 0.55, uLampNight);
  totalEmissiveRadiance += (diffuseColor.rgb * 0.45 + 0.10) * vec3(1.0, 0.66, 0.34) * (pool * on * 1.7);
}`
      );
  };
  mat.customProgramCacheKey = () => 'real-ground-terrain-' + keySuffix;
  return mat;
}

// Far Reno & Truckee Meadows valley terrain using nested USDA NAIP (naip-reno + naip-valley)
function createFarNaipMaterial(farUniforms, boxRect) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.98,
    metalness: 0.0,
  });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, farUniforms, { uDiscard: boxRect });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');

    const head = `#include <common>
varying vec3 vWorldPos;
uniform vec4 uDiscard;
uniform sampler2D uRenoMap;
uniform vec4 uRenoRect;
uniform sampler2D uValleyMap;
uniform vec4 uValleyRect;
uniform float uHasFarNaip;
vec3 dehazeFar(vec3 c) {
  vec3 d = max(vec3(0.0), (c - vec3(0.022, 0.024, 0.028)) * 1.08);
  float l = dot(d, vec3(0.299, 0.587, 0.114));
  return clamp(mix(vec3(l), d, 1.14), 0.0, 1.0);
}
`;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', head)
      .replace(
        '#include <map_fragment>',
        `if (vWorldPos.x > uDiscard.x && vWorldPos.x < uDiscard.z && vWorldPos.z > uDiscard.y && vWorldPos.z < uDiscard.w) discard;
{
  if (uHasFarNaip > 0.5) {
    vec2 vuv = clamp((vWorldPos.xz - uValleyRect.xy) / (uValleyRect.zw - uValleyRect.xy), 0.0, 1.0);
    vec3 col = dehazeFar(texture2D(uValleyMap, vuv).rgb);
    vec2 ruv = (vWorldPos.xz - uRenoRect.xy) / (uRenoRect.zw - uRenoRect.xy);
    vec2 edge = min(ruv, 1.0 - ruv);
    float inReno = smoothstep(0.0, 0.10, min(edge.x, edge.y));
    if (inReno > 0.001) {
      vec3 rcol = dehazeFar(texture2D(uRenoMap, clamp(ruv, 0.0, 1.0)).rgb);
      col = mix(col, rcol, inReno);
    }
    diffuseColor.rgb *= col;
  } else {
    // Clean Nevada valley/Sierra fallback strictly before NAIP streams in on Play
    float e = vWorldPos.y + 1370.0;
    vec3 valCol = mix(vec3(0.58, 0.54, 0.45), vec3(0.45, 0.43, 0.34), smoothstep(1420.0, 1750.0, e));
    valCol = mix(valCol, vec3(0.28, 0.34, 0.25), smoothstep(1880.0, 2220.0, e) * 0.7);
    diffuseColor.rgb *= valCol;
  }
}`
      );
  };
  mat.customProgramCacheKey = () => 'real-ground-far-naip';
  return mat;
}

export function createRealTerrain(ctx) {
  const { world, heightAt } = ctx;
  const b = world.meta.bounds;
  const W = b.maxX - b.minX, H = b.maxZ - b.minZ;
  const uvOf = (x, z) => [(x - b.minX) / W, (z - b.minZ) / H];

  const preNaipTex = buildPreNaipCanvas(world, b, 512, 712);
  const splat = buildSplatMap(world, b, ctx.quality);

  const lawnMat = getGroundMaterial(ctx, 'lawn');
  const dirtMat = getGroundMaterial(ctx, 'dirt');
  const gravelMat = getGroundMaterial(ctx, 'gravel');

  const flatLawn = makeFlatTex(95, 126, 62, true);
  const flatDirt = makeFlatTex(134, 114, 86, true);
  const flatGrav = makeFlatTex(154, 146, 134, true);
  const flatNrm = makeFlatTex(128, 128, 255, false);

  const sharedUniforms = {
    uBaseMap: { value: preNaipTex },
    uSplatMap: { value: splat.tex },
    uBoxRect: { value: new THREE.Vector4(b.minX, b.minZ, b.maxX, b.maxZ) },
    uLawnMap: { value: lawnMat.map || flatLawn },
    uLawnNorm: { value: lawnMat.normalMap || flatNrm },
    uLawnNrmScale: { value: lawnMat.normalScale ? lawnMat.normalScale.clone() : new THREE.Vector2(1, 1) },
    uDirtMap: { value: dirtMat.map || flatDirt },
    uDirtNorm: { value: dirtMat.normalMap || flatNrm },
    uDirtNrmScale: { value: dirtMat.normalScale ? dirtMat.normalScale.clone() : new THREE.Vector2(1, 1) },
    uGravelMap: { value: gravelMat.map || flatGrav },
    uTileInv: {
      value: new THREE.Vector3(
        1 / (lawnMat.userData?.realMaterial?.tileMeters || TILE_METERS.lawn),
        1 / (dirtMat.userData?.realMaterial?.tileMeters || TILE_METERS.dirt),
        1 / (gravelMat.userData?.realMaterial?.tileMeters || TILE_METERS.gravel)
      ),
    },
    uHasNaip: { value: 0.0 },
    uLampMap: LAMPLIGHT.map,
    uLampRect: LAMPLIGHT.rect,
    uLampNight: NIGHT,
  };

  // Sync T1's 2K photographed textures into the terrain splat uniforms on readyPromise, late registration, AND live render!
  const hookedPromises = new WeakSet();
  const syncT1Splat = () => {
    for (const m of [lawnMat, dirtMat, gravelMat]) {
      const rp = m?.userData?.realMaterial?.readyPromise;
      if (rp && !hookedPromises.has(rp) && typeof rp.then === 'function') {
        hookedPromises.add(rp);
        rp.then(syncT1Splat).catch(() => {});
      }
    }
    const nextLawnMap = lawnMat.map || flatLawn;
    const nextLawnNorm = lawnMat.normalMap || flatNrm;
    const nextDirtMap = dirtMat.map || flatDirt;
    const nextDirtNorm = dirtMat.normalMap || flatNrm;
    const nextGravMap = gravelMat.map || flatGrav;
    if (sharedUniforms.uLawnMap.value !== nextLawnMap) sharedUniforms.uLawnMap.value = nextLawnMap;
    if (sharedUniforms.uLawnNorm.value !== nextLawnNorm) sharedUniforms.uLawnNorm.value = nextLawnNorm;
    if (lawnMat.normalScale) sharedUniforms.uLawnNrmScale.value.copy(lawnMat.normalScale);
    else sharedUniforms.uLawnNrmScale.value.set(1, 1);
    sharedUniforms.uTileInv.value.x = 1 / (lawnMat.userData?.realMaterial?.tileMeters || TILE_METERS.lawn);
    if (sharedUniforms.uDirtMap.value !== nextDirtMap) sharedUniforms.uDirtMap.value = nextDirtMap;
    if (sharedUniforms.uDirtNorm.value !== nextDirtNorm) sharedUniforms.uDirtNorm.value = nextDirtNorm;
    if (dirtMat.normalScale) sharedUniforms.uDirtNrmScale.value.copy(dirtMat.normalScale);
    else sharedUniforms.uDirtNrmScale.value.set(1, 1);
    sharedUniforms.uTileInv.value.y = 1 / (dirtMat.userData?.realMaterial?.tileMeters || TILE_METERS.dirt);
    if (sharedUniforms.uGravelMap.value !== nextGravMap) sharedUniforms.uGravelMap.value = nextGravMap;
    sharedUniforms.uTileInv.value.z = 1 / (gravelMat.userData?.realMaterial?.tileMeters || TILE_METERS.gravel);
  };
  watchMaterialMaps(lawnMat, syncT1Splat);
  watchMaterialMaps(dirtMat, syncT1Splat);
  watchMaterialMaps(gravelMat, syncT1Splat);

  const nearRect = { value: new THREE.Vector4(1e9, 1e9, -1e9, -1e9) };
  const nearMat = createRealTerrainMaterial(sharedUniforms, null, 'near');
  const midMat = createRealTerrainMaterial(sharedUniforms, nearRect, 'mid');

  // Mid mesh: whole 2300x3200 m box at 10 m (12 m on low)
  const mc = ctx.quality === 'low' ? 12 : 10;
  const midGeo = gridGeometry(Math.round(W / mc), Math.round(H / mc), b.minX, b.minZ, mc, heightAt, uvOf, 40);
  const mid = new THREE.Mesh(midGeo, midMat);
  mid.receiveShadow = true;
  mid.name = 'terrain-mid';
  mid.onBeforeRender = syncT1Splat;
  ctx.scene.add(mid);

  // Far backdrop: 48x48 km Truckee Meadows valley with nested USDA NAIP
  const fg = ctx.farGrid;
  const stride = ctx.quality === 'low' ? 3 : 2;
  const fcell = fg.cell * stride;
  const fn = Math.floor((fg.nx - 1) / stride);
  const farGeo = gridGeometry(fn, fn, fg.x0, fg.z0, fcell, heightAt, () => [0, 0], 0);
  const farUniforms = {
    uRenoMap: { value: flatDirt },
    uRenoRect: { value: new THREE.Vector4(RENO_RECT.minX, RENO_RECT.minZ, RENO_RECT.maxX, RENO_RECT.maxZ) },
    uValleyMap: { value: flatDirt },
    uValleyRect: { value: new THREE.Vector4(VALLEY_RECT.minX, VALLEY_RECT.minZ, VALLEY_RECT.maxX, VALLEY_RECT.maxZ) },
    uHasFarNaip: { value: 0.0 },
  };
  const boxRect = { value: new THREE.Vector4(b.minX + 2, b.minZ + 2, b.maxX - 2, b.maxZ - 2) };
  const farMat = createFarNaipMaterial(farUniforms, boxRect);
  const far = new THREE.Mesh(farGeo, farMat);
  far.name = 'terrain-far';
  far.receiveShadow = false;
  ctx.scene.add(far);

  // Stream USDA NAIP aerials through T0's tiered loader once Play starts (zero bytes before Play!)
  enqueueTieredTexture(ctx, 'ground/naip-campus-{tier}.webp', {
    srgb: true,
    flipY: false,
    repeat: false,
    anisotropy: 8,
    onLoad(tex) {
      nearMat.map = tex;
      midMat.map = tex;
      sharedUniforms.uBaseMap.value = tex;
      sharedUniforms.uHasNaip.value = 1.0;
      nearMat.needsUpdate = true;
      midMat.needsUpdate = true;
    },
  });

  // Group far town + valley NAIP into one loader job
  const loadFarPair = async (tier) => {
    const t = ['high', 'medium', 'low'].includes(tier) ? tier : (ctx.quality || 'medium');
    const base = import.meta.env?.BASE_URL ?? './';
    const tl = new THREE.TextureLoader();
    const maxA = ctx.renderer?.capabilities?.getMaxAnisotropy?.() || 4;
    const prep = (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.flipY = false;
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.anisotropy = Math.min(t === 'low' ? 2 : 4, maxA);
      tex.needsUpdate = true;
      return tex;
    };
    const [renoTex, valleyTex] = await Promise.all([
      tl.loadAsync(base + realAssetDirectory + `ground/naip-reno-${t}.webp`).then(prep),
      tl.loadAsync(base + realAssetDirectory + `ground/naip-valley-${t}.webp`).then(prep),
    ]);
    farUniforms.uRenoMap.value = renoTex;
    farUniforms.uValleyMap.value = valleyTex;
    farUniforms.uHasFarNaip.value = 1.0;
  };
  if (ctx.real?.loader?.enqueue) {
    ctx.real.loader.enqueue({ load: loadFarPair }).catch((e) => console.warn('NAIP far load failed:', e));
  } else {
    void loadFarPair(ctx.quality || 'medium').catch(() => {});
  }

  // Near 2 m mesh following player / camera focus
  let near = null, cx = 1e9, cz = 1e9;
  function rebuild(px, pz) {
    const half = (NEAR_CELLS / 2) * 2;
    let x0 = Math.round((px - half) / 2) * 2;
    let z0 = Math.round((pz - half) / 2) * 2;
    x0 = Math.max(b.minX, Math.min(b.maxX - NEAR_CELLS * 2, x0));
    z0 = Math.max(b.minZ, Math.min(b.maxZ - NEAR_CELLS * 2, z0));
    const geo = gridGeometry(NEAR_CELLS, NEAR_CELLS, x0, z0, 2, heightAt, uvOf, 3);
    if (!near) {
      near = new THREE.Mesh(geo, nearMat);
      near.receiveShadow = true;
      near.name = 'terrain-near';
      near.onBeforeRender = syncT1Splat;
      ctx.scene.add(near);
    } else {
      near.geometry.dispose();
      near.geometry = geo;
    }
    nearRect.value.set(x0 + 0.5, z0 + 0.5, x0 + NEAR_CELLS * 2 - 0.5, z0 + NEAR_CELLS * 2 - 0.5);
    cx = px; cz = pz;
  }

  const api = {
    splat,
    update(px, pz) {
      if (Math.hypot(px - cx, pz - cz) > REBUILD_DIST) rebuild(px, pz);
    },
    meshes: () => [near, mid, far],
  };
  ctx.__realTerrainSplat = splat;
  return api;
}
