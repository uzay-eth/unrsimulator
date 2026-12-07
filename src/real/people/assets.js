import { realAssetDirectory } from '../core/asset-path.js';
// Asset loading for the `real` people: one index (people.json), two clip packs per gender, and per person a
// quantized GLB (LOD0 + LOD1 on one skeleton) plus a texture atlas, a normal atlas and a recolour mask.
// Everything is same-origin under /real/people/ and goes through T0's loader (ctx.real.loader) when present.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const root = () => globalThis.__REAL_ASSET_ROOT || import.meta.env?.BASE_URL || '/';
let BASE = root() + realAssetDirectory + 'people/';
export const mountsBase = () => root() + realAssetDirectory + 'mounts/';
export function setAssetRoot(r) { globalThis.__REAL_ASSET_ROOT = r; BASE = root() + realAssetDirectory + 'people/'; }

let gltfLoader = null;
const texLoader = new THREE.TextureLoader();
function gltf() { return gltfLoader || (gltfLoader = new GLTFLoader()); }

export function loadGLB(url) {
  return new Promise((resolve, reject) => gltf().load(url, resolve, undefined, reject));
}

// With the game's shared texture loading (ctx.real.textureLoading, src/real/materials/load-texture.js) the image is
// decoded off the main thread; without it (sandboxes, tests) through THREE.TextureLoader as before.
export function loadTex(url, { srgb = true, flipY = false } = {}, ctx = null) {
  const set = (t) => {
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 4;
    return t;
  };
  const shared = ctx?.real?.textureLoading;
  if (shared) return shared.load(url, { flip: flipY }).then(set); // the loader sets flipY for the path it took
  return new Promise((resolve, reject) => texLoader.load(url, (t) => {
    t.flipY = flipY; // glTF UV convention
    resolve(set(t));
  }, undefined, reject));
}

/** The textures go to the GPU now, one a frame, instead of all in the frame that first draws the body. */
export function texturesToGpu(ctx, textures) {
  return ctx?.real?.textureLoading?.toGpu?.(textures) ?? Promise.resolve();
}

function enqueue(ctx, job) {
  const L = ctx?.real?.loader;
  if (L && typeof L.enqueue === 'function') return L.enqueue(job);
  return job.load(ctx?.quality || 'high');
}

let indexP = null;
/**
 * people.json (6 KB). Always fetched at once (not through the Play-gated loader): every person, the player's own
 * body before Play included, needs it first.
 */
export function loadIndex() {
  if (indexP) return indexP;
  indexP = (async () => {
    const res = await fetch(BASE + 'people.json');
    if (!res.ok) throw new Error('people.json ' + res.status);
    return { index: await res.json() };
  })();
  indexP.catch(() => { indexP = null; });
  return indexP;
}

// Jobs either go through T0's loader (starts on Play, nearest first) or, with now = true, start at once. Only the
// local player's own body uses `now`, so Customize and the first frame of play show the realistic body.
function runJob(ctx, job, now) { return now ? job.load(ctx?.quality || 'high') : enqueue(ctx, job); }
// A queued entry that is later asked for `now` starts the immediate fetch; when the queued job runs it returns that
// result instead of fetching again (`superseded()`), so both callers share one asset and nothing loads twice. A
// queued entry whose job has already started (or finished) is simply shared.
function cached(map, key, now, make) {
  const e = map.get(key);
  if (e && (e.now || !now || e.started)) return e.p;
  let entry = null;
  const superseded = () => {
    if (entry) entry.started = true;
    const cur = map.get(key); return cur && cur !== entry && cur.now ? cur.p : null;
  };
  const p = make(superseded);
  entry = { p, now, started: false };
  map.set(key, entry);
  // a failed immediate fetch gives the queued entry it replaced back, unless that one has failed too
  p.catch(() => {
    entry.failed = true;
    if (map.get(key) === entry) { if (e && !e.failed) map.set(key, e); else map.delete(key); }
  });
  return p;
}

const clipCache = new Map(); // gender -> { p, now }
/** The clip pack of one gender (about 0.5 MB each). */
export function loadClips(ctx, g, now = false) {
  return cached(clipCache, g, now, (superseded) => runJob(ctx, {
    load: async () => {
      const s = superseded(); if (s) return s;
      const doc = await loadGLB(BASE + 'anim-' + g + '.glb');
      const clips = {};
      for (const c of doc.animations) clips[c.name] = c;
      return clips;
    },
  }, now));
}

// tier -> which files a person needs
export function texturePlan(tier) {
  if (tier === 'low') return { color: 'c1', normal: null };
  if (tier === 'medium') return { color: 'c1', normal: 'n1' };
  return { color: 'c2', normal: 'n1' };
}

const personCache = new Map(); // id -> { p: Promise<PersonAsset>, now }
/** People whose model has already arrived (id -> asset), for synchronous stand-ins. */
export const loadedPeople = new Map();
/**
 * Load one person model. Result: { id, meta, scene (template), lod0, lod1 (SkinnedMesh templates), textures, clips }.
 * pos: optional {x, z} so the loader fetches nearest first. now: fetch at once (the local player's own body).
 */
export function loadPerson(ctx, id, pos, now = false) {
  return cached(personCache, id, now, (superseded) => {
    const p = loadIndex().then((ix) => {
      const meta = ix.index.people.find((q) => q.id === id);
      if (!meta) throw new Error('unknown person ' + id);
      return runJob(ctx, {
        x: pos?.x, z: pos?.z,
        load: async (tier) => {
          const s = superseded(); if (s) return s;
          const plan = texturePlan(tier || ctx?.quality || 'high');
          const loads = await Promise.allSettled([
            loadGLB(BASE + id + (tier === 'low' ? '.l1.glb' : '.glb')),
            loadTex(BASE + id + '.' + plan.color + '.webp', {}, ctx),
            plan.normal ? loadTex(BASE + id + '.' + plan.normal + '.webp', { srgb: false }, ctx) : Promise.resolve(null),
            loadTex(BASE + id + '.m.webp', { srgb: false }, ctx),
            // already inside a loader job: fetch the clip pack directly (queuing it behind this job would deadlock,
            // T0's loader runs one job at a time)
            loadClips(ctx, meta.g, true),
          ]);
          const failed = loads.find((r) => r.status === 'rejected');
          if (failed) {
            for (const i of [1, 2, 3]) if (loads[i].status === 'fulfilled') loads[i].value?.dispose?.();
            throw failed.reason;
          }
          const [doc, map, normalMap, maskMap, clips] = loads.map((r) => r.value);
          maskMap.anisotropy = 1;
          maskMap.generateMipmaps = false;
          maskMap.minFilter = THREE.LinearFilter;
          await texturesToGpu(ctx, [map, normalMap, maskMap]);
          let lod0 = null, lod1 = null;
          doc.scene.traverse((o) => {
            if (o.isSkinnedMesh && o.name.startsWith('lod0')) lod0 = o;
            if (o.isSkinnedMesh && o.name.startsWith('lod1')) lod1 = o;
          });
          // gait: the gender's clip table of people.json (each walk and run take's speed and stride phase)
          return { id, meta, scene: doc.scene, lod0, lod1, textures: { map, normalMap, maskMap }, clips, gait: ix.index.anims?.[meta.g] || {} };
        },
      }, now);
    });
    p.then((a) => { if (!loadedPeople.has(id)) loadedPeople.set(id, a); }, () => {});
    return p;
  });
}

export function peopleIndexSync() { return indexP; }
