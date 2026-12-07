import { realAssetDirectory } from '../core/asset-path.js';
// Shared T1 material registry bridge, tiered WebP asset loader helper, and standalone
// procedural PBR fallbacks (used ONLY when T1's real/materials lane is not registered).
import * as THREE from 'three';

const BASE = (import.meta.env?.BASE_URL ?? './');
const texLoader = new THREE.TextureLoader();

// Deterministic 2D hash for procedural fallback textures
function hash2(x, y, seed = 1) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function vnoise(x, y, period, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const w = (n) => ((n % period) + period) % period;
  const a = hash2(w(xi), w(yi), seed);
  const b = hash2(w(xi + 1), w(yi), seed);
  const c = hash2(w(xi), w(yi + 1), seed);
  const d = hash2(w(xi + 1), w(yi + 1), seed);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}

function fbm(x, y, period, seed, oct = 4) {
  let sum = 0, amp = 0.5, norm = 0, freq = 1;
  for (let o = 0; o < oct; o++) {
    sum += amp * vnoise(x * freq, y * freq, period * freq, seed + o * 31);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function heightToNormalCanvas(hgt, S, strength = 2.6) {
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S;
  const g = cv.getContext('2d');
  const img = g.createImageData(S, S);
  const d = img.data;
  for (let y = 0; y < S; y++) {
    const ym = (y - 1 + S) % S, yp = (y + 1) % S;
    for (let x = 0; x < S; x++) {
      const xm = (x - 1 + S) % S, xp = (x + 1) % S;
      const dx = (hgt[y * S + xp] - hgt[y * S + xm]) * strength;
      const dy = (hgt[yp * S + x] - hgt[ym * S + x]) * strength;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const i = (y * S + x) * 4;
      d[i] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      d[i + 1] = Math.round((dy * inv * 0.5 + 0.5) * 255);
      d[i + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return cv;
}

// Tile sizes matching board/T1.md canonical catalog (1 UV unit = 1 meter)
export const TILE_METERS = {
  asphalt: 4.0,
  sidewalk_concrete: 3.0,
  concrete: 3.0,
  brick_pavers: 2.0,
  sandstone: 2.5,
  granite: 2.5,
  lawn: 3.5,
  dry_grass: 4.0,
  dirt: 3.5,
  gravel: 2.5,
  stone_riprap: 2.5,
  turf_field: 4.0,
  bark: 1.5,
  bark_conifer: 1.5,
  bark_pale: 1.5,
  wood: 2.0,
  metal_dark: 2.0,
  metal_panel: 2.5,
};

function makeFallbackMaps(id, renderer) {
  const S = 512;
  const colCv = document.createElement('canvas');
  colCv.width = S; colCv.height = S;
  const g = colCv.getContext('2d');
  const img = g.createImageData(S, S);
  const d = img.data;
  const hgt = new Float32Array(S * S);

  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const k = y * S + x;
      let r = 160, gr = 155, b = 148, h = 0.5;
      const n1 = fbm(u * 8, v * 8, 8, 11, 4);
      const n2 = fbm(u * 24, v * 24, 24, 53, 3);
      const grain = hash2(x, y, 97);

      if (id === 'asphalt') {
        // Sun-bleached Nevada aggregate road asphalt (warm weathered grey, gritty speckle, fine organic stress cracks — zero periodic lines!)
        const agg = (hash2(x, y, 97) - 0.5) * 34 + (hash2(x >> 1, y >> 1, 149) - 0.5) * 20;
        const patch = (n1 - 0.5) * 28 + (n2 - 0.5) * 18;
        // Irregular wandering hairline stress crack network (broken by low-freq mask so never repeats evenly)
        const mask = fbm(u * 3 + 0.4, v * 3 + 0.7, 3, 211, 2);
        const warp = (fbm(u * 6, v * 6, 6, 409, 3) - 0.5) * 1.6;
        const crA = Math.abs(fbm(u * 4 + warp, v * 4 - warp * 0.7, 4, 311, 2) - 0.5);
        const crack = (mask > 0.54 && crA < 0.013) ? (1 - crA / 0.013) * Math.min(1, (mask - 0.54) * 3.0) : 0;
        const vCol = Math.max(54, Math.min(176, 120 + patch + agg - crack * 48));
        r = vCol * 1.02; gr = vCol * 1.00; b = vCol * 0.96;
        h = 0.52 + (agg / 100) + (n2 - 0.5) * 0.18 - crack * 0.65;
      } else if (id === 'sidewalk_concrete') {
        // Broom-finished concrete slabs with crisp 1.5m expansion joints (2x2 slabs per 3m tile)
        const gx = Math.abs(((u * 2) % 1) - 0.5), gy = Math.abs(((v * 2) % 1) - 0.5);
        const seam = (gx > 0.488 || gy > 0.488) ? 1 : 0;
        const broom = (vnoise(u * 4, v * 96, 96, 17) - 0.5) * 8;
        const stain = (n1 - 0.5) * 22 + (n2 - 0.5) * 10;
        const base = 186 + stain + broom + (grain - 0.5) * 8;
        const f = seam ? 0.64 : 1.0;
        r = base * 1.02 * f; gr = base * 0.99 * f; b = base * 0.94 * f;
        h = seam ? 0.1 : 0.6 + (n2 - 0.5) * 0.14 + broom * 0.006;
      } else if (id === 'concrete') {
        const base = 172 + (n1 - 0.5) * 22 + (n2 - 0.5) * 12 + (grain - 0.5) * 12;
        r = base * 1.01; gr = base * 0.99; b = base * 0.95;
        h = 0.5 + (n2 - 0.5) * 0.25 + (grain - 0.5) * 0.15;
      } else if (id === 'brick_pavers') {
        // Running-bond warm terracotta clay brick pavers (like Sproul & UNR plazas!)
        const rows = 16, cols = 8;
        const ry = v * rows;
        const row = Math.floor(ry);
        const fy = ry - row;
        const rx = u * cols + (row % 2) * 0.5;
        const col = Math.floor(rx);
        const fx = rx - col;
        const mortar = (fx < 0.055 || fx > 0.945 || fy < 0.095 || fy > 0.905);
        if (mortar) {
          const m = 132 + (grain - 0.5) * 18;
          r = m * 1.02; gr = m * 0.98; b = m * 0.91;
          h = 0.15;
        } else {
          const bh = hash2(col % cols, row % rows, 211);
          const bh2 = hash2(col % cols, row % rows, 307);
          const wear = (n1 - 0.5) * 20 + (n2 - 0.5) * 14 + (grain - 0.5) * 10;
          r = 158 + (bh - 0.5) * 34 + wear;
          gr = 96 + (bh - 0.5) * 24 + (bh2 - 0.5) * 12 + wear * 0.7;
          b = 76 + (bh - 0.5) * 18 + wear * 0.5;
          h = 0.72 + (n2 - 0.5) * 0.2 + (bh - 0.5) * 0.12;
        }
      } else if (id === 'sandstone') {
        const base = 212 + (n1 - 0.5) * 18 + (n2 - 0.5) * 10 + (grain - 0.5) * 10;
        r = base * 1.02; gr = base * 0.98; b = base * 0.89;
        h = 0.55 + (n2 - 0.5) * 0.22 + (grain - 0.5) * 0.14;
      } else if (id === 'granite' || id === 'stone_riprap') {
        const speck = grain > 0.75 ? 24 : grain < 0.2 ? -30 : 0;
        const base = (id === 'stone_riprap' ? 136 : 164) + (n1 - 0.5) * 30 + (n2 - 0.5) * 18 + speck;
        r = base * 1.02; gr = base * 1.0; b = base * 0.96;
        h = 0.5 + (n1 - 0.5) * 0.5 + (n2 - 0.5) * 0.3;
      } else if (id === 'lawn' || id === 'turf_field') {
        // Richly mottled, blade-textured real turf (clumps, clover/thatch pockets, warm dry flecks — never flat green!)
        const blades = vnoise(u * 64, v * 64, 64, 71) * 0.65 + vnoise(u * 128, v * 128, 128, 137) * 0.35;
        const clump = n1;
        const pocket = n2;
        const dry = Math.max(0, pocket - 0.56) * 2.1;
        const lush = Math.max(0, 0.44 - clump) * 1.6;
        r = 66 + clump * 38 + dry * 58 - lush * 16 + (blades - 0.5) * 26 + (grain - 0.5) * 14;
        gr = 96 + clump * 40 + dry * 28 - lush * 10 + (blades - 0.5) * 32 + (grain - 0.5) * 16;
        b = 40 + clump * 16 + dry * 12 - lush * 8 + (blades - 0.5) * 16 + (grain - 0.5) * 10;
        h = 0.25 + blades * 0.55 + pocket * 0.20;
      } else if (id === 'dry_grass') {
        const blades = vnoise(u * 48, v * 48, 48, 83);
        r = 148 + (n1 - 0.5) * 32 + (blades - 0.5) * 24;
        gr = 132 + (n1 - 0.5) * 26 + (blades - 0.5) * 20;
        b = 84 + (n1 - 0.5) * 18 + (blades - 0.5) * 14;
        h = 0.30 + blades * 0.50 + n2 * 0.20;
      } else if (id === 'dirt') {
        const pebbles = vnoise(u * 48, v * 48, 48, 173);
        const base = 112 + (n1 - 0.5) * 32 + (n2 - 0.5) * 22 + (pebbles - 0.5) * 18 + (grain - 0.5) * 16;
        r = base * 1.14; gr = base * 0.94; b = base * 0.70;
        h = 0.40 + (n2 - 0.5) * 0.45 + (pebbles - 0.5) * 0.30;
      } else if (id === 'gravel') {
        const pebbles = fbm(u * 32, v * 32, 32, 191, 3);
        const base = 144 + (pebbles - 0.5) * 58 + (n1 - 0.5) * 20 + (grain - 0.5) * 18;
        r = base * 1.04; gr = base * 0.99; b = base * 0.90;
        h = pebbles;
      } else if (id === 'bark' || id === 'bark_conifer' || id === 'bark_pale') {
        // Chunky scaly/plated tree bark with vertical ridges AND horizontal plate cross-breaks (zero stretched stripes!)
        const warpU = (fbm(u * 8, v * 8, 8, 17, 3) - 0.5) * 0.36;
        const warpV = (fbm(u * 6, v * 10, 10, 61, 3) - 0.5) * 0.24;
        const ridge = fbm((u + warpU * 0.24) * 14, (v + warpV * 0.12) * 8, 14, id === 'bark_conifer' ? 23 : 41, 4);
        const plates = fbm((u + warpU * 0.15) * 10, (v + warpV * 0.18) * 16, 16, 89, 3);
        // Horizontal cross-fissures breaking long ridges into chunky natural bark scales/plates
        const crossBreak = Math.abs(fbm(u * 6 + warpU, v * 18, 18, 131, 2) - 0.5);
        const crossCut = crossBreak < 0.045 ? (1 - crossBreak / 0.045) * 0.45 : 0;
        const plateMask = Math.max(0, Math.min(1, (ridge * 0.58 + plates * 0.42 - 0.28) * 2.15 - crossCut));
        const fissure = plateMask * plateMask * (3 - 2 * plateMask);
        const fine = (grain - 0.5) * 18 + (vnoise(u * 64, v * 48, 64, 151) - 0.5) * 16;
        if (id === 'bark_conifer') {
          // Ponderosa pine / spruce: scaly cinnamon-brown / warm grey-brown bark plates with dark fissures
          r = 48 + fissure * 98 + fine;
          gr = 35 + fissure * 70 + fine * 0.85;
          b = 27 + fissure * 50 + fine * 0.75;
        } else if (id === 'bark_pale') {
          const mottle = fbm(u * 6, v * 6, 6, 67, 3);
          r = 96 + fissure * 78 + (mottle - 0.5) * 34 + fine;
          gr = 92 + fissure * 72 + (mottle - 0.5) * 30 + fine;
          b = 84 + fissure * 62 + (mottle - 0.5) * 26 + fine;
        } else {
          // American elm / oak: weathered silver-grey & taupe ridged bark plates
          r = 54 + fissure * 86 + fine;
          gr = 50 + fissure * 78 + fine;
          b = 44 + fissure * 66 + fine;
        }
        h = fissure * 0.85 + (grain - 0.5) * 0.15;
      } else if (id === 'wood') {
        const plank = Math.floor(v * 6);
        const streak = fbm(u * 3, v * 32, 32, 109 + plank * 7, 3);
        const seam = ((v * 6) % 1) < 0.04 ? 0.55 : 1.0;
        const pOff = (hash2(plank, 1, 55) - 0.5) * 18;
        r = (132 + (streak - 0.5) * 28 + pOff) * seam;
        gr = (96 + (streak - 0.5) * 22 + pOff * 0.8) * seam;
        b = (68 + (streak - 0.5) * 16 + pOff * 0.6) * seam;
        h = seam < 1 ? 0.15 : 0.55 + streak * 0.25;
      } else if (id === 'metal_dark') {
        const vCol = 44 + (n2 - 0.5) * 8;
        r = vCol * 0.96; gr = vCol * 1.02; b = vCol * 1.0;
        h = 0.5 + (n2 - 0.5) * 0.05;
      } else if (id === 'metal_panel') {
        const vCol = 152 + (n2 - 0.5) * 14;
        r = vCol; gr = vCol * 1.01; b = vCol * 1.03;
        h = 0.5 + (n2 - 0.5) * 0.06;
      }

      d[k * 4] = Math.max(0, Math.min(255, Math.round(r)));
      d[k * 4 + 1] = Math.max(0, Math.min(255, Math.round(gr)));
      d[k * 4 + 2] = Math.max(0, Math.min(255, Math.round(b)));
      d[k * 4 + 3] = 255;
      hgt[k] = h;
    }
  }
  g.putImageData(img, 0, 0);

  const nrmCv = heightToNormalCanvas(hgt, S, id.startsWith('bark') ? 5.6 : id === 'brick_pavers' ? 3.5 : id === 'lawn' ? 3.4 : 2.6);
  const maxAniso = Math.min(8, renderer?.capabilities?.getMaxAnisotropy?.() || 4);
  const tileM = TILE_METERS[id] || 3.0;
  const rep = 1 / tileM;

  const map = new THREE.CanvasTexture(colCv);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(rep, rep);
  map.anisotropy = maxAniso;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;

  const normalMap = new THREE.CanvasTexture(nrmCv);
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.set(rep, rep);
  normalMap.anisotropy = maxAniso;
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;

  return { map, normalMap, tileMeters: tileM };
}

const FALLBACK_CACHE = new WeakMap();

function applyStandaloneFallback(mat, id, renderer) {
  if (typeof document === 'undefined') return;
  const maps = makeFallbackMaps(id, renderer);
  const isMetal = id === 'metal_dark' || id === 'metal_panel';
  mat.color.setHex(0xffffff);
  mat.map = maps.map;
  mat.normalMap = maps.normalMap;
  mat.normalScale.set(id.startsWith('bark') ? 1.55 : 0.92, id.startsWith('bark') ? 1.55 : 0.92);
  mat.roughness = isMetal ? (id === 'metal_dark' ? 0.42 : 0.35) : (id === 'asphalt' ? 0.88 : id === 'brick_pavers' ? 0.82 : 0.90);
  mat.metalness = isMetal ? (id === 'metal_dark' ? 0.65 : 0.78) : 0.0;
  mat.userData.__t5Fallback = { id, tileMeters: maps.tileMeters };
  mat.needsUpdate = true;
}

// Returns the STABLE registry-issued MeshStandardMaterial when ctx.real.materials exists
// (so late T1 register(id, t1Mat) -> shared.copy(t1Mat) updates T5's held reference in-place!).
// Populates procedural PBR fallback textures in-place ONLY while the registry entry has no T1 maps yet.
export function getGroundMaterial(ctx, id, opts = {}) {
  const reg = ctx.real?.materials;
  if (reg && typeof reg.get === 'function') {
    const regMat = reg.get(id);
    // If T1 has not registered yet (flat registry default), populate standalone fallback in-place on regMat.
    // Whenever T1 registers later via reg.register(id, incoming), shared.copy(incoming) overwrites these
    // fallback fields directly on regMat so every consumer automatically receives T1's real PBR material!
    if (!regMat.userData?.realMaterial && !regMat.userData?.__t5Fallback && !regMat.map) {
      applyStandaloneFallback(regMat, id, ctx.renderer);
    }
    if (!opts.extraClone) return regMat;

    // Clone only when caller needs distinct polygonOffset / side / shader while staying 100% live-synced
    // with regMat both on late registration AND on T1's async WebP texture streaming!
    const clone = regMat.clone();
    clone.userData = { ...regMat.userData, __sourceMat: regMat };
    if (opts.polygonOffset) {
      clone.polygonOffset = true;
      clone.polygonOffsetFactor = opts.polygonOffsetFactor ?? -1;
      clone.polygonOffsetUnits = opts.polygonOffsetUnits ?? -2;
    }
    if (opts.side !== undefined) clone.side = opts.side;

    let hookedPromise = null;
    const syncFromT1 = () => {
      let dirty = false;
      if (clone.map !== regMat.map) { clone.map = regMat.map; dirty = true; }
      if (clone.normalMap !== regMat.normalMap) { clone.normalMap = regMat.normalMap; dirty = true; }
      if (clone.roughnessMap !== regMat.roughnessMap) { clone.roughnessMap = regMat.roughnessMap; dirty = true; }
      if (clone.aoMap !== regMat.aoMap) { clone.aoMap = regMat.aoMap; dirty = true; }
      if (regMat.normalScale && clone.normalScale && !clone.normalScale.equals(regMat.normalScale)) {
        clone.normalScale.copy(regMat.normalScale);
        dirty = true;
      }
      if (regMat.color && !clone.color.equals(regMat.color)) { clone.color.copy(regMat.color); dirty = true; }
      if (regMat.roughness !== clone.roughness) { clone.roughness = regMat.roughness; dirty = true; }
      if (regMat.metalness !== clone.metalness) { clone.metalness = regMat.metalness; dirty = true; }
      const rp = regMat.userData?.realMaterial?.readyPromise;
      if (rp && rp !== hookedPromise && typeof rp.then === 'function') {
        hookedPromise = rp;
        rp.then(syncFromT1).catch(() => {});
      }
      if (dirty) clone.needsUpdate = true;
    };
    const rp0 = regMat.userData?.realMaterial?.readyPromise;
    if (rp0 && typeof rp0.then === 'function') {
      hookedPromise = rp0;
      rp0.then(syncFromT1).catch(() => {});
    }
    clone.userData.__syncFromT1 = syncFromT1;
    return clone;
  }

  // Fallback only when no ctx.real.materials registry is provided at all (e.g. isolated sandbox without real/base)
  let cache = FALLBACK_CACHE.get(ctx);
  if (!cache) FALLBACK_CACHE.set(ctx, cache = new Map());
  const key = id + (opts.polygonOffset ? ':po' + (opts.polygonOffsetFactor ?? -1) : '') + (opts.side !== undefined ? ':s' + opts.side : '');
  if (cache.has(key)) return cache.get(key);

  const mat = new THREE.MeshStandardMaterial({
    color: 0xb9b2a5,
    roughness: 0.88,
    metalness: 0.0,
    polygonOffset: !!opts.polygonOffset,
    polygonOffsetFactor: opts.polygonOffsetFactor ?? 0,
    polygonOffsetUnits: opts.polygonOffsetUnits ?? 0,
    side: opts.side !== undefined ? opts.side : THREE.FrontSide,
  });
  applyStandaloneFallback(mat, id, ctx.renderer);
  cache.set(key, mat);
  return mat;
}

// Subscribe to a ground material's textures (handles async T1 loading cleanly!)
export function watchMaterialMaps(mat, onReady) {
  if (!mat) return;
  const emit = () => {
    if (mat.map) onReady(mat);
  };
  emit();
  const rp = mat.userData?.realMaterial?.readyPromise;
  if (rp && typeof rp.then === 'function') {
    rp.then(() => emit()).catch(() => {});
  }
}

// Queue a tiered WebP texture through T0's ctx.real.loader (never fetches before Play!)
export function enqueueTieredTexture(ctx, pattern, opts = {}) {
  const {
    x, z,
    srgb = true,
    flipY = true,
    repeat = false,
    anisotropy = 8,
    onLoad,
  } = opts;

  const loader = ctx.real?.loader;
  const doLoad = async (tier) => {
    const t = ['high', 'medium', 'low'].includes(tier) ? tier : (ctx.quality || 'medium');
    const url = BASE + realAssetDirectory + pattern.replace('{tier}', t);
    const tex = await texLoader.loadAsync(url);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.flipY = flipY;
    tex.wrapS = tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    const maxA = ctx.renderer?.capabilities?.getMaxAnisotropy?.() || 4;
    tex.anisotropy = Math.min(anisotropy, t === 'low' ? 2 : t === 'medium' ? 4 : maxA);
    tex.needsUpdate = true;
    if (onLoad) onLoad(tex, t);
    return tex;
  };

  if (loader && typeof loader.enqueue === 'function') {
    const job = x != null && z != null ? { x, z, load: doLoad } : { load: doLoad };
    return loader.enqueue(job).catch((err) => {
      console.warn('real/ground asset load failed (keeping fallback):', pattern, err);
      return null;
    });
  }
  return doLoad(ctx.quality || 'medium').catch(() => null);
}
