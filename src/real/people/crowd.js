// Campus crowd for the `real` look, installed from register(ctx) as a scene.onBeforeRender adapter (T0's decision:
// src/npc/** stays frozen). Each frame, after the classic crowd has written its instanced layers:
//  - reads the human layers (npc:walkersA/B/C, npc:sitters, npc:cyclists): position, heading, scale, and the
//    per-instance appearance (aAnim: phase, amplitude, skin index, hair index; aTopCol);
//  - the nearest N people (per quality tier) become real animated Rocketbox people: walkers and joggers with
//    speed-matched gaits (speed measured from their motion), Quad lawn sitters seated on the grass, cyclists on
//    real bicycles;
//  - walkers further away (and network capsule markers) become person impostors, up to the tier's budget;
//  - the classic human layers, the scooter riders and the capsule markers are not drawn at all (hidden each frame;
//    their buffers are left intact). Scooter riders have no realistic replacement yet. Wildlife is untouched;
//  - people are pooled per model and reused; animation updates thin out with distance; one instanced layer draws
//    all their contact shadows.
import * as THREE from 'three';
import { loadIndex, loadPerson } from './assets.js';
import { Person, contactShadowTexture } from './person.js';
import { RealBike } from './bike.js';
import { PACK_COLOURS } from './backpack.js';
import { ImpostorLayer } from './impostor.js';

export const CROWD_TIERS = {
  high: { near: 32, radius: 75, bikes: 6, shadowCast: 10, far: 280, impostors: 160, cell: 64 },
  medium: { near: 22, radius: 55, bikes: 4, shadowCast: 0, far: 220, impostors: 120, cell: 48 },
  low: { near: 7, radius: 34, bikes: 1, shadowCast: 0, far: 150, impostors: 60, cell: 32 }, // each real person is a draw: 7 keeps the phone count at or under T0's baseline
};
const WALKERS = new Set(['walkersA', 'walkersB', 'walkersC']);
const LAYERS = ['walkersA', 'walkersB', 'walkersC', 'sitters', 'cyclists'];
const IDLE_CLIPS = ['idle', 'talk', 'phone', 'look'];
const MAX_BLOBS = 48;

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

function hashInts(a, b, c) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/** True when every instance of an InstancedMesh has been collapsed to zero scale (drawn by us instead). */
export function allCollapsed(m) {
  const a = m.instanceMatrix.array;
  for (let i = 0; i < m.count; i++) { const o = i * 16; if (a[o] !== 0 || a[o + 2] !== 0 || a[o + 5] !== 0) return false; }
  return true;
}

/**
 * Turn the network code's far-player capsule markers into person impostors, up to `cap` impostors in all (the tier's
 * budget), nearest to (cx, cz) first when they do not all fit (the network buffer is not sorted). The capsule batch
 * itself is hidden by the adapter in the real look, so a marker over the budget is not drawn (never a capsule).
 * Returns how many were taken.
 */
export function absorbMarkers(imp, mk, nPeople, touched, cap = imp.max, cx = 0, cz = 0) {
  if (!mk || !mk.count) return 0; // count, not visible: we hide the markers ourselves
  const a = mk.instanceMatrix.array, col = mk.instanceColor?.array;
  let order = [];
  for (let i = 0; i < mk.count; i++) { const o = i * 16; if (a[o] !== 0 || a[o + 2] !== 0 || a[o + 5] !== 0) order.push(i); }
  if (order.length > Math.min(cap, imp.max) - imp.n) {
    const d2 = (i) => (a[i * 16 + 12] - cx) ** 2 + (a[i * 16 + 14] - cz) ** 2;
    order = order.map((i) => [d2(i), i]).sort((u, v) => u[0] - v[0]).map((u) => u[1]);
  }
  let n = 0;
  for (const i of order) {
    const o = i * 16;
    const tc = col ? Math.round(col[i * 3] * 255) * 65536 + Math.round(col[i * 3 + 1] * 255) * 256 + Math.round(col[i * 3 + 2] * 255) : i;
    const seed = hashInts(tc & 0xffff, 7, tc >> 16);
    if (imp.n >= Math.min(cap, imp.max)) break;
    imp.push(a[o + 12], a[o + 13], a[o + 14], Math.atan2(a[o + 8], a[o + 10]), seed % nPeople, (seed % 97) / 97, 1, 1.8);
    n++;
  }
  return n;
}

/** How far a person's fade-in has come, 0..1 (1 when it is not fading): the share of its contact blob to draw. */
export function blobFade(person) {
  const f = person?.fade;
  return f && f.dur > 0 ? Math.min(1, Math.max(0, f.t / f.dur)) : 1;
}

// Person.stepFade keeps the sun shadow (and backpack and hat) back until the body is 60 % in: the shadow pass ignores
// opacity. The crowd sets castShadow on its people every frame, which undid that: a body that had only begun to fade
// in already cast its whole shadow.
export const SHADOW_FROM = 0.6;
export function shadowHeld(person) { return blobFade(person) < SHADOW_FROM; }

/** The crowd's one blob material reads a per-instance strength (aFade) and multiplies the blob's alpha by it. */
export function fadeBlobMaterial(mat) {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aFade;\nvarying float vFade;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = aFade;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFade;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vFade;');
  };
  mat.customProgramCacheKey = () => 'real-crowd-blob-fade-v1';
  return mat;
}

export function installRealCrowd(ctx) {
  const scene = ctx.scene;
  if (!scene || scene.__realCrowd) return scene?.__realCrowd || null;
  const crowd = new RealCrowd(ctx);
  const prev = scene.onBeforeRender;
  scene.onBeforeRender = function (renderer, sc, camera, target) {
    if (typeof prev === 'function') prev.call(this, renderer, sc, camera, target);
    // run for the main camera whether the frame goes to the screen or into the lighting lane's post-processing
    // target (high/medium), once per frame; other cameras (reflections, probes) are left alone
    if (camera !== ctx.camera) return;
    const now = performance.now();
    if (now - crowd._lastRun < 4) { crowd.hideReplaced(); return; }
    crowd._lastRun = now;
    try { crowd.frame(camera); } catch (err) { console.error('[real/people] crowd', err); }
  };
  crowd.uninstall = () => { scene.onBeforeRender = prev; crowd.dispose(); scene.__realCrowd = null; };
  scene.__realCrowd = crowd;
  if (typeof window !== 'undefined') window.__realCrowd = crowd;
  return crowd;
}

class RealCrowd {
  constructor(ctx) {
    this.ctx = ctx;
    this.layers = null;
    this.people = []; this.strides = null;
    this.assets = new Map();
    this.pool = new Map();
    this.live = []; // { kind, x, z, person, id, bike, vel, seen }
    this.frameNo = 0;
    this._lastT = 0;
    this._lastRun = -1e9;
    this._hidden = [];
    this._markerLookT = -1e9;
    this.hidden = false;
    this.stats = { real: 0, classic: 0, bikes: 0 };
    const geo = new THREE.PlaneGeometry(1, 1); geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ map: contactShadowTexture(), transparent: true, depthWrite: false, opacity: ctx.quality === 'high' ? 0.6 : 0.75,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: false });
    // a person fades in over 0.4 s (Person.fadeIn); the blob under it takes the same share, instead of standing at
    // full strength under a body that is not there yet
    this.blobFade = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BLOBS).fill(1), 1);
    this.blobFade.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFade', this.blobFade);
    fadeBlobMaterial(mat);
    this.blobs = new THREE.InstancedMesh(geo, mat, MAX_BLOBS); this.blobs.count = 0; this.blobs.frustumCulled = false; this.blobs.renderOrder = 1;
    this.blobs.name = 'real:crowdShadows';
    this.root = new THREE.Group(); this.root.name = 'real:crowd';
    this.imp = new ImpostorLayer(ctx, Math.max(...Object.values(CROWD_TIERS).map((t) => t.impostors)));
    this.baking = false;
    ctx.scene.add(this.blobs, this.root);
    loadIndex(ctx).then((ix) => {
      this.people = ix.index.people.map((p) => p.id);
      this.strides = {};
      for (const g of ['m', 'f']) { this.strides[g] = {}; for (const [k, v] of Object.entries(ix.index.anims[g])) if (v.stride) this.strides[g][k] = v.stride; }
      // the crowd draws from all 16 people: queue them all once (nearest-first is the loader's job)
      for (const id of this.people) {
        this.assets.set(id, null);
        loadPerson(this.ctx, id).then((a) => this.assets.set(id, a)).catch(() => this.assets.delete(id));
      }
    }).catch(() => {});
  }

  tier() { return CROWD_TIERS[this.ctx.quality] || CROWD_TIERS.medium; }

  findLayers() {
    if (this.layers) return this.layers;
    const out = {};
    for (const k of LAYERS) { const m = this.ctx.scene.getObjectByName('npc:' + k); if (!m) return null; out[k] = m; }
    this.layers = out;
    return out;
  }

  _acquire(id, x, z, seed) {
    const asset = this.assets.get(id);
    if (!asset) {
      if (!this.assets.has(id)) {
        this.assets.set(id, null);
        loadPerson(this.ctx, id, { x, z }).then((a) => this.assets.set(id, a)).catch(() => this.assets.delete(id));
      }
      return null;
    }
    const list = this.pool.get(id);
    let p = list && list.pop();
    if (!p) {
      p = new Person(asset, { quality: this.ctx.quality, strides: this.strides[asset.meta.g], seed,
        // backpacks are a draw each: the phone tier's crowd goes without them (its draw count must not grow)
        backpack: this.ctx.quality !== 'low' && seed % 9 < 5 ? PACK_COLOURS[seed % PACK_COLOURS.length] : null,
        idleClip: IDLE_CLIPS[seed % IDLE_CLIPS.length], walkClip: seed % 2 ? 'walk' : 'walk2', castShadow: false });
      p.shadow.visible = false;
    }
    this.root.add(p.object);
    p.fadeIn(0.4);
    return p;
  }

  _release(e) {
    e.person.object.removeFromParent();
    e.person.ride = null;
    if (!this.pool.has(e.id)) this.pool.set(e.id, []);
    this.pool.get(e.id).push(e.person);
    if (e.bike) { e.bike.object.removeFromParent(); (this.bikePool || (this.bikePool = [])).push(e.bike); }
  }

  setHidden(v) {
    this.hidden = !!v;
    if (this.hidden) {
      this.root.visible = false;
      this.blobs.visible = false;
      if (this.imp?.mesh) this.imp.mesh.visible = false;
    }
  }

  frame(camera) {
    const L = this.findLayers();
    // in the real look no classic figure is ever drawn: every human crowd layer, the scooter riders and the
    // network's capsule markers are skipped each frame; people appear as realistic bodies or impostors (fading in)
    if (L) {
      const t = performance.now();
      let hiddenDirty = !this._hidden.length;
      if (!this.markers && t - this._markerLookT > 3000) {
        this._markerLookT = t;
        this.markers = this.ctx.scene.getObjectByName('net-markers') || null;
        if (this.markers) hiddenDirty = true;
      }
      if (!this.scooters && t - (this._scooterLookT || -1e9) > 3000) {
        this._scooterLookT = t;
        this.scooters = this.ctx.scene.getObjectByName('npc:scooters') || null;
        if (this.scooters) hiddenDirty = true;
      }
      if (hiddenDirty) {
        this._hidden = [...LAYERS.map((k) => L[k]), this.scooters, this.markers].filter(Boolean);
      }
      this.hideReplaced();
    }
    if (this.hidden || this.ctx?.previewClear) {
      this.root.visible = false;
      this.blobs.visible = false;
      if (this.imp?.mesh) this.imp.mesh.visible = false;
      return;
    }
    this.root.visible = true;
    this.blobs.visible = true;
    if (!L || !this.strides || !this.people.length) return;
    const now = performance.now();
    const dt = this._lastT ? Math.min((now - this._lastT) / 1000, 0.1) : 1 / 60;
    this._lastT = now;
    this.frameNo++;
    const T = this.tier();
    const cx = camera.position.x, cz = camera.position.z;
    const r2 = T.radius * T.radius;
    const f2 = T.far * T.far;
    // 0. bake the far-crowd sprites once every person is loaded
    if (!this.imp.ready && !this.baking && this.people.every((id) => this.assets.get(id))) {
      this.baking = true;
      const bakers = this.people.map((id, i) => new Person(this.assets.get(id), { quality: this.ctx.quality, strides: this.strides[this.assets.get(id).meta.g], seed: i, castShadow: false }));
      try { this.imp.bake(this.ctx.renderer, bakers, T.cell); } catch (err) { console.warn('[real/people] impostor bake failed', err); }
      for (const b of bakers) b.dispose();
    }
    const far = [];
    // 1. gather candidates from the classic instance buffers
    const cand = [];
    for (const k of LAYERS) {
      const mesh = L[k];
      // count, not visible: the classic layers are skipped (hidden) by us each frame, their buffers stay current
      if (!mesh.count) continue;
      const a = mesh.instanceMatrix.array;
      for (let i = 0; i < mesh.count; i++) {
        const o = i * 16;
        const x = a[o + 12], z = a[o + 14];
        const d2 = (x - cx) ** 2 + (z - cz) ** 2;
        if (a[o] === 0 && a[o + 2] === 0) continue; // collapsed
        if (d2 > r2) { if (d2 < f2 && WALKERS.has(k)) far.push(i, k); continue; }
        cand.push({ k, mesh, i, x, y: a[o + 13], z, rotY: Math.atan2(a[o + 8], a[o + 10]), sc: Math.hypot(a[o], a[o + 2]), d2 });
      }
    }
    cand.sort((u, v) => u.d2 - v.d2);
    // 2. choose the nearest N (with a bike cap)
    const chosen = [];
    let bikes = 0;
    for (const c of cand) {
      if (chosen.length >= T.near) break;
      if (c.k === 'cyclists') { if (bikes >= T.bikes) continue; bikes++; }
      chosen.push(c);
    }
    // walkers inside the radius but over the tier's cap become impostors too (never a classic figure up close)
    const chosenSet = new Set(chosen);
    const over = [];
    for (const c of cand) if (!chosenSet.has(c) && WALKERS.has(c.k)) over.push(c.i, c.k);
    far.unshift(...over);
    // 3. match to live people (same layer, nearest within 2.5 m)
    for (const e of this.live) e.seen = false;
    for (const c of chosen) {
      let best = null, bd = 6.25;
      for (const e of this.live) {
        if (e.seen || e.kind !== c.k) continue;
        const d = (e.x - c.x) ** 2 + (e.z - c.z) ** 2;
        if (d < bd) { bd = d; best = e; }
      }
      if (best) { best.seen = true; c.e = best; }
    }
    for (let j = this.live.length - 1; j >= 0; j--) if (!this.live[j].seen) { this._release(this.live[j]); this.live.splice(j, 1); }
    // 4. create new ones (appearance from aAnim skin/hair index and the top colour)
    for (const c of chosen) {
      if (c.e) continue;
      const anim = c.mesh.geometry.getAttribute('aAnim');
      const top = c.mesh.geometry.getAttribute('aTopCol');
      const skin = anim ? anim.array[c.i * 4 + 2] | 0 : 0;
      const hair = anim ? anim.array[c.i * 4 + 3] | 0 : 0;
      const tc = top ? Math.round(top.array[c.i * 3] * 255) * 65536 + Math.round(top.array[c.i * 3 + 1] * 255) * 256 + Math.round(top.array[c.i * 3 + 2] * 255) : 0;
      const seed = hashInts(skin, hair, tc);
      let id = this.people[seed % this.people.length];
      // the nearest people are always real: until this person's model has streamed in, a loaded one stands in
      if (!this.assets.get(id)) {
        this._acquire(id, c.x, c.z, 0); // queues the load
        const ready = this.people.filter((q) => this.assets.get(q));
        if (ready.length) id = ready[seed % ready.length];
      }
      const person = this._acquire(id, c.x, c.z, seed % 1000);
      if (!person) continue;
      // outfit variety: about half wear the classic crowd's own top (and some its trousers) over the photographed fabric
      const bot = c.mesh.geometry.getAttribute('aBotCol');
      const bc = bot ? Math.round(bot.array[c.i * 3] * 255) * 65536 + Math.round(bot.array[c.i * 3 + 1] * 255) * 256 + Math.round(bot.array[c.i * 3 + 2] * 255) : null;
      person.setLook((seed >> 3) % 2 ? { top: tc, bottom: (seed >> 5) % 3 === 0 ? bc : null } : null);
      const e = { kind: c.k, x: c.x, z: c.z, person, id, bike: null, vel: c.k === 'cyclists' ? 4.5 : c.k === 'sitters' ? 0 : 1.35, seen: true };
      if (c.k === 'cyclists') {
        e.bike = (this.bikePool && this.bikePool.pop()) || new RealBike(this.ctx, null);
        person.object.add(e.bike.object);
      }
      this.live.push(e); c.e = e; c.fresh = true;
    }
    // 5. drive them, collapse their classic instance, write contact shadows
    let nb = 0, cast = 0, real = 0, fadeMoved = false;
    const touched = new Set();
    for (const c of chosen) {
      const e = c.e; if (!e) continue;
      real++;
      const p = e.person;
      if (!c.fresh && dt > 0) {
        const v = Math.hypot(c.x - e.x, c.z - e.z) / dt;
        if (v < 12) e.vel += (v - e.vel) * Math.min(1, dt * 3);
      }
      e.x = c.x; e.z = c.z;
      p.object.position.set(c.x, c.y, c.z);
      p.object.rotation.y = c.rotY;
      const sc = Math.min(1.04, Math.max(0.95, c.sc || 1));
      p.object.scale.setScalar(sc);
      const d = Math.sqrt(c.d2);
      p.setLOD(this.ctx.quality === 'low' || d > 20 ? 1 : 0);
      const every = d < 25 ? 1 : d < 45 ? 2 : 3;
      p._acc = (p._acc || 0) + dt;
      if (c.fresh || (this.frameNo + (p.seed % every)) % every === 0) {
        const st = c.k === 'sitters' ? { speed: 0, grounded: true, emote: 'sit' }
          : c.k === 'cyclists' ? { speed: Math.max(e.vel, 2), grounded: true, mode: 'bike' }
            : { speed: e.vel, grounded: true };
        if (e.bike) { e.bike.update(p._acc, st); p.ride = e.bike.rideFor(p); }
        p.update(Math.min(p._acc, 0.1), st);
        p._acc = 0;
      } else {
        p.object.updateMatrixWorld(true); // the render already refreshed matrices before this hook ran
      }
      // The sun shadow is decided after the body's fade step, so the crowd has the last word in the frame: a reused
      // body goes back to the pool still casting, and Person.stepFade gives such a body its shadow back as it passes
      // 60 %, whether or not it is one of the ten nearest.
      const castNow = cast < T.shadowCast && d < 35 && !shadowHeld(p); if (castNow) cast++;
      for (const m of p.meshes) m.castShadow = castNow;
      // the classic layers are hidden as a whole (hideReplaced), so their buffers are left intact: a second render
      // before the next simulation update gathers the same people again
      if (nb < MAX_BLOBS) {
        const w = e.bike ? 0.45 : c.k === 'sitters' ? 0.85 : 0.6, l = e.bike ? 1.45 : c.k === 'sitters' ? 1.0 : 0.5;
        _q.setFromAxisAngle(_up, c.rotY); _p.set(c.x, c.y + 0.02, c.z); _s.set(w * sc, 1, l * sc);
        const share = Math.fround(blobFade(p));
        if (this.blobFade.array[nb] !== share) { this.blobFade.array[nb] = share; fadeMoved = true; }
        this.blobs.setMatrixAt(nb++, _m.compose(_p, _q, _s));
      }
    }
    // 6. far walkers -> impostors (nearest first up to the tier cap); their classic instance is collapsed too
    if (this.imp.ready) {
      this.imp.begin();
      // other players beyond the network code's nearest few are drawn as capsule markers: make them people too
      if (this.markers) absorbMarkers(this.imp, this.markers, this.people.length, touched, T.impostors, cx, cz);
      for (let j = 0; j < far.length && this.imp.n < T.impostors; j += 2) {
        const i = far[j], mesh = L[far[j + 1]];
        const a = mesh.instanceMatrix.array, o = i * 16;
        const anim = mesh.geometry.getAttribute('aAnim'), top = mesh.geometry.getAttribute('aTopCol');
        const skin = anim ? anim.array[i * 4 + 2] | 0 : 0, hair = anim ? anim.array[i * 4 + 3] | 0 : 0;
        const tc = top ? Math.round(top.array[i * 3] * 255) * 65536 + Math.round(top.array[i * 3 + 1] * 255) * 256 + Math.round(top.array[i * 3 + 2] * 255) : 0;
        const seed = hashInts(skin, hair, tc);
        const sc = Math.min(1.04, Math.max(0.95, Math.hypot(a[o], a[o + 2]) || 1));
        this.imp.push(a[o + 12], a[o + 13], a[o + 14], Math.atan2(a[o + 8], a[o + 10]), seed % this.people.length, (seed % 97) / 97, sc, 1.8);
      }
      const night = this.ctx.nightFactor ? this.ctx.nightFactor() : 0;
      this.imp.end(now / 1000, 1 - 0.7 * night);
      this.stats.impostors = this.imp.n;
    }
    for (const m of touched) m.instanceMatrix.needsUpdate = true;
    // a classic layer (or the network markers) whose every instance is now drawn by us is skipped for this frame,
    // so replacing figures never adds a draw call; the classic code sets visibility again on its next update
    this.hideReplaced();
    this.blobs.count = nb; this.blobs.instanceMatrix.needsUpdate = true;
    if (fadeMoved) this.blobFade.needsUpdate = true; // only while somebody is fading in: no upload on a settled frame
    this.stats.real = real; this.stats.classic = cand.length - real; this.stats.bikes = bikes;
  }

  hideReplaced() { for (const m of this._hidden) m.visible = false; }

  /** PEOPLE-API: the nearest realistic crowd body within r metres, as a handle; null if none. */
  nearPerson(x, z, r) {
    let best = null, bd = r * r;
    for (const e of this.live) { const d = (e.x - x) ** 2 + (e.z - z) ** 2; if (d < bd) { bd = d; best = e; } }
    if (!best) return null;
    const e = best, live = () => this.live.includes(e);
    const pos = e.person.object.position;
    return {
      x: pos.x, y: pos.y, z: pos.z, heading: e.person.object.rotation.y,
      bodyId: e.id, gender: e.id?.[0] === 'f' || e.id?.[0] === 'm' ? e.id[0] : null,
      handSocket: (side = 'right') => (live() ? e.person.sockets[side] || null : null),
      handWorldPosition: (side = 'right', out) => (live() && e.person.sockets[side] ? e.person.sockets[side].getWorldPosition(out || new THREE.Vector3()) : null),
      playOneShot: (name, opts) => (live() ? e.person.playOneShot(name, opts) : 0),
    };
  }

  dispose() {
    for (const e of this.live) e.person.dispose();
    for (const list of this.pool.values()) for (const p of list) p.dispose();
    this.live.length = 0; this.pool.clear();
    this.blobs.removeFromParent(); this.blobs.geometry.dispose(); this.blobs.material.dispose();
    this.root.removeFromParent(); this.imp.dispose();
  }
}
