// Lane T1 (materials) entry point for UNR Simulator (`real` skin).
// Registers photographed CC0 PBR materials and architectural glass on `ctx.real.materials`
// synchronously, and schedules progressive WebP streaming through `ctx.real.loader`.

import {
  PBR_IDS,
  GLASS_IDS,
  GLASS_SPECS,
  MATERIAL_IDS,
  MATERIAL_ALIASES,
  MANIFEST_TOTALS_BYTES,
  resolveMaterialId,
  normalizeTier,
  getMaterialSpec,
} from './catalog.js';
import { patchPbrMaterial, patchGlassMaterial } from './shaders.js';
import { createTextureLoading } from './load-texture.js';

export {
  PBR_IDS,
  GLASS_IDS,
  MATERIAL_IDS,
  MATERIAL_ALIASES,
  MANIFEST_TOTALS_BYTES,
  resolveMaterialId,
  getMaterialSpec,
};

function anisotropyForTier(renderer, tier) {
  const cap = renderer?.capabilities?.getMaxAnisotropy?.() || 4;
  const target = tier === 'high' ? 16 : tier === 'medium' ? 8 : 4;
  return Math.max(1, Math.min(cap, target));
}

function configureTexture(THREE, tex, { srgb, tileMeters, anisotropy }) {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  const rep = 1 / (tileMeters || 2.0);
  tex.repeat.set(rep, rep);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  tex.channel = 0; // UV0 so procedural single-UV meshes get full photographed micro-AO
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * The texture slots applyTexturesForMaterial fills on a photographed material once its three images have arrived
 * (after Play). Engine.precompile links the shader programs for that state before the start screen, through
 * `withFutureTextures`, so the list is kept here, next to the code that fills them.
 */
export function textureSlots(spec) {
  const slots = ['map', 'normalMap', 'roughnessMap', 'aoMap'];
  if ((spec?.metalness || 0) > 0) slots.push('metalnessMap');
  return slots;
}

// Resolves in the next animation frame. A hidden tab gets no animation frames: the timer keeps textures arriving there.
function defaultNextFrame() {
  if (typeof requestAnimationFrame !== 'function') return Promise.resolve();
  return new Promise((resolve) => {
    let frame = 0;
    const timer = setTimeout(() => { if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame); resolve(); }, 100);
    frame = requestAnimationFrame(() => { clearTimeout(timer); resolve(); });
  });
}

function makeReadyState() {
  let resolveReady;
  const readyPromise = new Promise((r) => { resolveReady = r; });
  const readyListeners = new Set();
  const updateListeners = new Set();
  return {
    readyPromise,
    onReady(cb) {
      if (this.loaded) { cb(this); return () => {}; }
      readyListeners.add(cb);
      return () => readyListeners.delete(cb);
    },
    onUpdate(cb) {
      updateListeners.add(cb);
      if (this.loaded) cb(this);
      return () => updateListeners.delete(cb);
    },
    markLoaded() {
      const first = !this.loaded;
      this.loaded = true;
      this.revision = (this.revision || 0) + 1;
      if (first) {
        resolveReady(this);
        for (const cb of [...readyListeners]) {
          try { cb(this); } catch { /* listener error isolated */ }
        }
        readyListeners.clear();
      }
      for (const cb of [...updateListeners]) {
        try { cb(this); } catch { /* listener error isolated */ }
      }
    },
  };
}

/**
 * Builds and registers all T1 PBR materials and architectural glass on `ctx.real.materials`,
 * queuing WebP texture loads through `ctx.real.loader` (zero fetches before Play).
 *
 * @param {object} ctx Engine context (THREE, renderer, quality, events, real: { materials, loader })
 * @param {{ loadTexture?: (THREE, url) => Promise<import('three').Texture>, baseUrl?: string, nextFrame?: () => Promise<void>, textureLoading?: { load(url: string): Promise<import('three').Texture>, restore(onPicture?: Function): number } }} opts
 */
export function createMaterialsController(ctx, opts = {}) {
  const THREE = ctx.THREE;
  const registry = ctx.real.materials;
  const loader = ctx.real.loader;
  // src/real/materials/load-texture.js: decoded off the main thread where the browser can, an <img> otherwise
  const loading = opts.loadTexture ? null : (opts.textureLoading || createTextureLoading(THREE, () => ctx.renderer?.getContext?.()));
  const loadTexture = opts.loadTexture || ((_THREE, url) => loading.load(url));
  const baseUrl = opts.baseUrl || '';
  const initialTier = normalizeTier(ctx.quality);

  const materials = new Map();
  let currentTier = initialTier;
  let loadGeneration = 0;
  let disposed = false;

  const resolveUrl = (relUrl) => (baseUrl ? new URL(relUrl.replace(/^\.\//, ''), baseUrl).href : relUrl);

  // 1. Register MeshPhysicalMaterial glass variants FIRST (before any lane calls get(id))
  // so T0's registry preserves the MeshPhysicalMaterial subclass.
  for (const id of GLASS_IDS) {
    const g = GLASS_SPECS[id];
    const mat = new THREE.MeshPhysicalMaterial({
      color: g.color,
      roughness: g.roughness,
      metalness: g.metalness,
      ior: 1.52,
      reflectivity: 0.92,
      clearcoat: g.clearcoat,
      clearcoatRoughness: g.clearcoatRoughness,
      envMapIntensity: 1.15,
    });
    patchGlassMaterial(mat, {
      variant: g.variant,
      paneSize: g.paneSize,
      nightOccupancy: g.nightOccupancy,
      nightIntensity: g.nightIntensity,
      tint: g.tint,
      skyReflectBoost: g.skyReflectBoost,
    });
    const ready = makeReadyState();
    mat.userData.realMaterial = {
      id,
      category: 'glass',
      mode: 'glass',
      tileMeters: g.tileMeters,
      tier: currentTier,
      urls: null,
      loaded: false,
      revision: 0,
      readyPromise: ready.readyPromise,
      onReady: ready.onReady,
      onUpdate: ready.onUpdate,
      _markLoaded: ready.markLoaded,
    };
    ready.markLoaded.call(mat.userData.realMaterial);
    const shared = registry.register(id, mat);
    materials.set(id, shared);
  }

  // 2. Register all 36 photographed PBR MeshStandardMaterials with calibrated placeholders
  // and anti-tiling / distance-AA shaders.
  for (const id of PBR_IDS) {
    const spec = getMaterialSpec(id, currentTier);
    const mat = new THREE.MeshStandardMaterial({
      color: spec.fallbackColor,
      roughness: spec.roughness ?? 1.0,
      metalness: spec.metalness ?? 0.0,
      normalScale: new THREE.Vector2(spec.normalScale ?? 1.0, spec.normalScale ?? 1.0),
      aoMapIntensity: spec.aoIntensity ?? 0.85,
      envMapIntensity: spec.metalness > 0.4 ? 1.0 : 0.85,
    });
    patchPbrMaterial(mat, {
      mode: spec.mode,
      tier: currentTier,
      key: id,
    });

    const ready = makeReadyState();
    const meta = {
      id,
      category: spec.category,
      mode: spec.mode,
      hero: spec.hero,
      core: spec.core,
      tileMeters: spec.tileMeters,
      tier: currentTier,
      urls: {
        color: resolveUrl(spec.urls.color),
        normal: resolveUrl(spec.urls.normal),
        orm: resolveUrl(spec.urls.orm),
      },
      loaded: false,
      revision: 0,
      readyPromise: ready.readyPromise,
      onReady: ready.onReady,
      onUpdate: ready.onUpdate,
      _markLoaded: ready.markLoaded,
      _textures: null,
    };
    mat.userData.realMaterial = meta;

    const shared = registry.register(id, mat);
    // Ensure userData persists even if registry copied onto an earlier fallback
    shared.userData.realMaterial = meta;
    materials.set(id, shared);
  }

  // 3. Register aliases pointing to the exact same shared Material instance (0 extra bytes/draw-states)
  for (const [alias, canonical] of Object.entries(MATERIAL_ALIASES)) {
    const shared = materials.get(canonical);
    if (shared) registry.register(alias, shared);
  }

  // One at a time, a frame apart: whoever asks waits for the frame after the previous asker's.
  const nextFrame = opts.nextFrame || defaultNextFrame;
  let lastTurn = Promise.resolve();
  function frameTurn() {
    const mine = lastTurn.then(nextFrame, nextFrame);
    lastTurn = mine;
    return mine;
  }

  // Ahead of use. Not on a lost graphics context: three.js would run the upload against nothing and report it done,
  // and the texture's decoded picture would be let go without ever being on the GPU.
  function toGpu(tex) {
    try {
      if (ctx.renderer?.getContext?.()?.isContextLost?.()) return;
      ctx.renderer?.initTexture?.(tex);
    } catch { /* uploaded on first use instead */ }
  }

  async function applyTexturesForMaterial(id, tier, generation) {
    const mat = materials.get(id);
    if (!mat || disposed || generation !== loadGeneration) return;
    const spec = getMaterialSpec(id, tier);
    if (!spec?.urls) return;

    const urls = {
      color: resolveUrl(spec.urls.color),
      normal: resolveUrl(spec.urls.normal),
      orm: resolveUrl(spec.urls.orm),
    };

    // all three or none: when one image fails, the two that arrived are let go (a decoded picture each) before the
    // failure is passed on
    const loads = await Promise.allSettled([
      loadTexture(THREE, urls.color),
      loadTexture(THREE, urls.normal),
      loadTexture(THREE, urls.orm),
    ]);
    const failed = loads.find((r) => r.status === 'rejected');
    if (failed) {
      for (const r of loads) if (r.status === 'fulfilled') r.value?.dispose?.();
      throw failed.reason;
    }
    const [colorTex, normalTex, ormTex] = loads.map((r) => r.value);

    if (disposed || generation !== loadGeneration) {
      colorTex.dispose?.();
      normalTex.dispose?.();
      ormTex.dispose?.();
      return;
    }

    const anisotropy = anisotropyForTier(ctx.renderer, tier);
    configureTexture(THREE, colorTex, { srgb: true, tileMeters: spec.tileMeters, anisotropy });
    configureTexture(THREE, normalTex, { srgb: false, tileMeters: spec.tileMeters, anisotropy });
    configureTexture(THREE, ormTex, { srgb: false, tileMeters: spec.tileMeters, anisotropy });

    // docs/wave2/speed: the images go to the GPU ahead of use, spread over frames, one material at a time: the colour
    // map in one frame, the two smaller maps in the next, and only then does the material take them. Before, every
    // material of a batch that arrived together was uploaded (three images each) inside one frame of play.
    // A renderer without initTexture, a failing upload, or a lost graphics context leaves the upload to the first frame
    // that draws it, as before.
    const stale = () => disposed || generation !== loadGeneration;
    await frameTurn();
    if (!stale()) toGpu(colorTex);
    if (!stale()) await frameTurn();
    if (!stale()) { toGpu(normalTex); toGpu(ormTex); }
    if (stale()) {
      colorTex.dispose?.();
      normalTex.dispose?.();
      ormTex.dispose?.();
      return;
    }

    const meta = mat.userData.realMaterial;
    const prev = meta._textures;

    // Reset placeholder tint to pure white so photographed sRGB albedo renders at true value.
    mat.color.setHex(0xffffff);
    mat.map = colorTex;
    mat.normalMap = normalTex;
    mat.roughnessMap = ormTex;
    mat.aoMap = ormTex;
    if ((spec.metalness || 0) > 0) {
      mat.metalnessMap = ormTex;
    }
    // Re-patch shader if quality tier changed between low <-> medium/high (stochastic hex toggle)
    if (meta.tier !== tier && spec.mode === 'stochastic') {
      mat.onBeforeCompile = () => {};
      patchPbrMaterial(mat, { mode: spec.mode, tier, key: id });
    }
    mat.needsUpdate = true;

    meta.tier = tier;
    meta.urls = urls;
    meta._textures = { colorTex, normalTex, ormTex };

    if (prev) {
      prev.colorTex?.dispose?.();
      prev.normalTex?.dispose?.();
      prev.ormTex?.dispose?.();
    }

    // Always notify update listeners (and resolve readyPromise on first install) so T4/T5 consumers
    // packing texture arrays observe every tier replacement cleanly.
    meta._markLoaded.call(meta);
  }

  /**
   * Runs fn(changed materials) while every photographed material that has no textures yet carries a stand-in in exactly the slots its
   * textures will fill, then puts the materials back as they were. For linking, ahead of time, the shader programs
   * these materials need after their textures arrive: a program's key reads of a texture only that it is there and
   * which uv channel it uses (configureTexture: channel 0), never its pixels, so the program linked for the stand-in
   * is the one the real textures use. Nothing is drawn or uploaded with the stand-in.
   */
  function withFutureTextures(fn) {
    if (disposed) return fn(new Set());
    const standIn = new THREE.Texture();
    standIn.channel = 0;
    const touched = [];
    for (const id of PBR_IDS) {
      const mat = materials.get(id);
      if (!mat || mat.userData.realMaterial?._textures) continue; // already has its real textures
      const slots = textureSlots(getMaterialSpec(id, currentTier)).filter((slot) => !mat[slot]);
      for (const slot of slots) mat[slot] = standIn;
      touched.push([mat, slots]);
    }
    try {
      return fn(new Set(touched.map(([mat]) => mat)));
    } finally {
      for (const [mat, slots] of touched) {
        for (const slot of slots) if (mat[slot] === standIn) mat[slot] = null;
        mat.needsUpdate = true;
      }
      standIn.dispose();
    }
  }

  function syncGlassTier(tier) {
    for (const id of GLASS_IDS) {
      const m = materials.get(id);
      const meta = m?.userData?.realMaterial;
      if (meta && meta.tier !== tier) {
        meta.tier = tier;
        meta._markLoaded.call(meta);
      }
    }
  }

  function enqueueAll(generation, explicitTier) {
    // Load core hero campus surfaces first (brick, pavers, sandstone, granite, concrete, asphalt,
    // sidewalk, lawn, bark), then stream remaining sets in compact parallel batches of 6.
    const coreIds = PBR_IDS.filter((id) => getMaterialSpec(id, currentTier)?.core);
    const restIds = PBR_IDS.filter((id) => !getMaterialSpec(id, currentTier)?.core);

    const enqueueBatch = (ids) => {
      if (!ids.length) return;
      const p = loader.enqueue({
        load: async (loaderTier) => {
          // a batch queued before a later quality switch (or before dispose) is overtaken: it must not set the tier
          // back or announce it to the glass listeners (issue #103)
          if (disposed || generation !== loadGeneration) return 0;
          const t = normalizeTier(explicitTier || loaderTier);
          currentTier = t;
          syncGlassTier(t);
          const results = await Promise.allSettled(
            ids.map((id) => applyTexturesForMaterial(id, t, generation))
          );
          for (let i = 0; i < results.length; i++) {
            if (results[i].status === 'rejected') {
              console.warn(`[real/materials] failed to load ${ids[i]} (${t}):`, results[i].reason);
            }
          }
          return ids.length;
        },
      });
      // Always attach a rejection handler per contract (keeps fallbacks on any error).
      p.catch((err) => console.warn('[real/materials] batch error:', err));
    };

    for (let i = 0; i < coreIds.length; i += 4) enqueueBatch(coreIds.slice(i, i + 4));
    for (let i = 0; i < restIds.length; i += 6) enqueueBatch(restIds.slice(i, i + 6));
  }

  // Queue initial load (does not run until Play calls loader.start()).
  enqueueAll(loadGeneration, null);

  // Handle live quality changes dispatched by Engine.setQuality(q).
  const onQualityChange = (ev) => {
    const nextTier = normalizeTier(ev?.detail?.quality || ctx.quality);
    if (nextTier === currentTier || disposed) return;
    currentTier = nextTier;
    syncGlassTier(nextTier);
    loadGeneration += 1;
    enqueueAll(loadGeneration, nextTier);
  };
  ctx.events?.addEventListener?.('quality', onQualityChange);

  // A restored graphics context has lost every texture; three.js uploads each again from its image, and the textures
  // whose decoded bitmap was let go after the first upload get their picture back here (load-texture.js: restore).
  const canvas = ctx.renderer?.domElement;
  // Each picture goes to the GPU when it is back, one a frame, as when it was first applied: its decoded copy is not
  // kept until the material is next seen.
  const onContextRestored = () => {
    if (disposed && !(loading?.live?.() > 0)) {
      canvas?.removeEventListener?.('webglcontextrestored', onContextRestored);
      return;
    }
    loading?.restore((tex, stillWanted) => {
      if (disposed) return; // (a texture made for another loader) its picture is back; uploaded at first use
      frameTurn().then(() => {
        if (disposed || !stillWanted()) return;
        toGpu(tex);
      });
    });
  };
  canvas?.addEventListener?.('webglcontextrestored', onContextRestored);

  const api = {
    materials,
    get(id) { return registry.get(resolveMaterialId(id)); },
    getSpec: getMaterialSpec,
    listIds: () => [...MATERIAL_IDS],
    getTier: () => currentTier,
    withFutureTextures,
    setTier(tier) {
      const next = normalizeTier(tier);
      if (next === currentTier || disposed) return;
      currentTier = next;
      syncGlassTier(next);
      loadGeneration += 1;
      enqueueAll(loadGeneration, next);
    },
    dispose() {
      disposed = true;
      ctx.events?.removeEventListener?.('quality', onQualityChange);
      if (ctx.real?.textureLoading && loading) delete ctx.real.textureLoading;
      for (const mat of materials.values()) {
        const tex = mat.userData?.realMaterial?._textures;
        if (tex) {
          tex.colorTex?.dispose?.();
          tex.normalTex?.dispose?.();
          tex.ormTex?.dispose?.();
        }
      }
      // textures made for other loaders (the people) outlive this controller and still need their pictures back
      // after a lost context: the listener goes only when none of them is left
      if (!(loading?.live?.() > 0)) canvas?.removeEventListener?.('webglcontextrestored', onContextRestored);
    },
  };

  if (ctx.real) {
    ctx.real.materialCatalog = api;
    // For other loaders of this renderer (the people): the same off-main-thread decoding, and the same one-upload-a-
    // frame turn as the materials, so a body's textures are on the GPU before the frame that first draws it.
    if (loading) {
      ctx.real.textureLoading = {
        load: (url, o) => loading.load(url, o),
        async toGpu(textures) {
          for (const tex of textures) {
            if (!tex) continue;
            await frameTurn();
            if (disposed) return;
            toGpu(tex);
          }
        },
      };
    }
  }
  return api;
}

/**
 * Synchronous lane entry point called by `src/real/skin.js`.
 * Registers all T1 materials on `ctx.real.materials` and schedules async WebP streaming
 * on `ctx.real.loader`.
 */
export function register(ctx) {
  createMaterialsController(ctx);
}
