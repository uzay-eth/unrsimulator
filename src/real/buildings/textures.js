// Texture arrays for the building material: one layer per material id (layers.js). Starts from placeholders and swaps in
// lane T1's photographed maps (color.webp sRGB, normal.webp, orm.webp = AO/roughness/metal) as they load.
import * as THREE from 'three';
import { LAYERS, placeholderLayer } from './layers.js';

export const LAYER_SIZE = { high: 1024, medium: 512, low: 256 };

export function createArrays(quality = 'high', renderer = null) {
  const S = LAYER_SIZE[quality] || 512;
  const n = LAYERS.length;
  const alb = new Uint8Array(S * S * 4 * n);
  const nrm = new Uint8Array(S * S * 4 * n);
  // placeholders are drawn at <= 256 and repeated, so start-up stays fast at 1024
  const PS = Math.min(S, 256);
  for (let i = 0; i < n; i++) {
    const p = placeholderLayer(LAYERS[i], PS);
    blit(alb, i, S, p.albedo, PS);
    blit(nrm, i, S, p.nrm, PS);
  }
  const mk = (data, srgb) => {
    const t = new THREE.DataArrayTexture(data, S, S, n);
    t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = renderer ? Math.min(quality === 'low' ? 4 : 8, renderer.capabilities.getMaxAnisotropy()) : 4;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  const visData = new Uint8Array(4096 * 2);
  const vis = new THREE.DataTexture(visData, 4096, 2, THREE.RedFormat, THREE.UnsignedByteType);
  vis.needsUpdate = true;
  return { albedo: mk(alb, true), normal: mk(nrm, false), vis, visData, size: S, loaded: new Set() };
}

// tile a small square image into a layer (wrap) — used for placeholders and for maps smaller than the layer
function blit(dst, layer, S, src, PS) {
  const base = layer * S * S * 4;
  if (PS === S) { dst.set(src, base); return; }
  for (let y = 0; y < S; y++) {
    const sy = y % PS;
    for (let x = 0; x < S; x += PS) {
      const w = Math.min(PS, S - x);
      dst.set(src.subarray(sy * PS * 4, sy * PS * 4 + w * 4), base + (y * S + x) * 4);
    }
  }
}

async function loadPixels(url, S) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  const blob = await res.blob();
  const bmp = await createImageBitmap(blob, { resizeWidth: S, resizeHeight: S, resizeQuality: 'high', imageOrientation: 'flipY', colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(S, S) : Object.assign(document.createElement('canvas'), { width: S, height: S });
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  bmp.close?.();
  return g.getImageData(0, 0, S, S).data;
}

// resolve(id) -> { color, normal, orm } URLs or null. Loads nearest-first by the order given (most used layers first).
export async function loadPhotographed(arrays, resolve, order = null) {
  const S = arrays.size;
  const idx = order || LAYERS.map((_, i) => i);
  let done = 0;
  for (const i of idx) {
    const L = LAYERS[i];
    let urls = null;
    try { urls = await resolve(L.id); } catch { urls = null; }
    if (!urls || !urls.color) continue;
    try {
      const [c, nm, orm] = await Promise.all([loadPixels(urls.color, S), urls.normal ? loadPixels(urls.normal, S) : null, urls.orm ? loadPixels(urls.orm, S) : null]);
      const base = i * S * S * 4;
      const A = arrays.albedo.image.data, N = arrays.normal.image.data;
      A.set(c, base);
      for (let k = 0; k < S * S; k++) {
        const o = base + k * 4, s = k * 4;
        N[o] = nm ? nm[s] : 128; N[o + 1] = nm ? nm[s + 1] : 128;
        N[o + 2] = orm ? orm[s + 1] : Math.round(L.rough * 255);
        N[o + 3] = orm ? orm[s] : 255;
      }
      arrays.albedo.addLayerUpdate(i); arrays.albedo.needsUpdate = true;
      arrays.normal.addLayerUpdate(i); arrays.normal.needsUpdate = true;
      arrays.loaded.add(L.id);
      done++;
    } catch (e) {
      console.warn('[real/buildings] material', L.id, 'not loaded:', e.message);
    }
  }
  return done;
}
