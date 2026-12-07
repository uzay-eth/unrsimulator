// Lane T4: every ordinary building (not one of the landmarks) in the `real` look.
//
// createRealBuildings(ctx, hidden) -> { mesh, nightUniform, update(x, z), stats, entrances, dispose }
//   the same shape the engine expects from the classic createBuildings(ctx, hidden).
//
// Two levels: a far SHELL for every building in one mesh, and NEAR detail built lazily in 120 m tiles around the focus,
// nearest first, a few milliseconds per frame. When a tile's near mesh is in the scene its buildings' shell walls are
// switched off through a per-building visibility texture (also in the shadow pass). Footprints, heights and colliders
// are the data's; colliders stay the engine's (engine.js adds them from world.json for every skin).
import * as THREE from 'three';
import { NIGHT, HOUR } from '../../world/night.js';
import { Geo } from './geo.js';
import { styleFor } from './style.js';
import { planBuilding } from './layout.js';
import { addShell, roofFor } from './shell.js';
import { buildNear } from './near.js';
import { createArrays, loadPhotographed } from './textures.js';
import { createBuildingMaterial, createShellDepthMaterial } from './material.js';
import { LAYERS } from './layers.js';
import { centroid, bbox, segDist } from './util.js';
import { parkedCars } from '../cars/placements.js';
import { createParkedCars } from '../cars/index.js';

export const TIERS = {
  high: { radius: 170, budgetMs: 4, detail: 1 },
  medium: { radius: 110, budgetMs: 3, detail: 0.85 },
  // phone: shell only (its painted windows still show parallax reveals and sun-shadow lines), so it stays under classic
  low: { radius: 0, budgetMs: 2, detail: 0.7 },
};
const TILE = 120;

// nearest distance to a footpath (campus entrances) or a street (town doors)
function segIndex(world, test) {
  const CELL = 32, g = new Map();
  for (const r of world.roads) {
    if (!test(r) || r.tunnel || !r.pts || r.pts.length < 2) continue;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [x0, z0] = r.pts[i], [x1, z1] = r.pts[i + 1];
      const seg = [x0, z0, x1, z1];
      for (let ci = Math.floor(Math.min(x0, x1) / CELL); ci <= Math.floor(Math.max(x0, x1) / CELL); ci++) {
        for (let cj = Math.floor(Math.min(z0, z1) / CELL); cj <= Math.floor(Math.max(z0, z1) / CELL); cj++) {
          const k = ci + ',' + cj; let a = g.get(k); if (!a) g.set(k, (a = [])); a.push(seg);
        }
      }
    }
  }
  return (x, z, maxD) => {
    let best = maxD;
    const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL), rr = Math.ceil(maxD / CELL);
    for (let i = ci - rr; i <= ci + rr; i++) for (let j = cj - rr; j <= cj + rr; j++) {
      const a = g.get(i + ',' + j); if (!a) continue;
      for (const [x0, z0, x1, z1] of a) { const d = segDist(x, z, x0, z0, x1, z1); if (d < best) best = d; }
    }
    return best;
  };
}
const FOOT = new Set(['footway', 'path', 'pedestrian', 'cycleway', 'steps']);
const STREET = new Set(['residential', 'primary', 'secondary', 'tertiary', 'unclassified', 'living_street', 'service', 'primary_link', 'secondary_link', 'tertiary_link', 'trunk']);

export function planAll(ctx, hidden, opts = {}) {
  const { world } = ctx;
  const env = {
    heightAt: ctx.heightAt,
    pathDist: segIndex(world, (r) => FOOT.has(r.kind)),
    roadDist: segIndex(world, (r) => STREET.has(r.kind)),
  };
  const recs = [];
  world.buildings.forEach((b, idx) => {
    if (hidden && hidden.has(b.id)) return;
    if (!b.fp || b.fp.length < 3) return;
    const st = styleFor(b);
    const roof = roofFor(b, st, !!opts.lite);
    if (roof.synthetic) { st.topY = Math.min(st.topY, roof.eave - b.base - 0.3); st.parapet = 0; }
    st.wallTop = roof.eave - b.base;
    // single-storey buildings on a slope stand their floor on the highest ground, with the foundation showing below
    if (['house', 'utility', 'shop', 'pavilion', 'apartment'].includes(st.arch) && st.wallTop < st.gh + st.sh * 0.8) {
      let gmax = -Infinity;
      for (const [x, z] of b.fp) gmax = Math.max(gmax, ctx.heightAt(x, z));
      const f0 = Math.max(0, Math.min(gmax - b.base, 1.4, st.wallTop - 2.6));
      if (f0 > 0.12) { st.sill += f0; st.head += f0; st.gh += f0; st.sh += f0; st.plinth = Math.max(st.plinth, f0 + 0.2); st.topY = Math.min(st.wallTop - 0.1, Math.max(st.topY, st.head + (st.gh - st.sh) + 0.05)); }
    }
    const plan = planBuilding(b, idx, st, env);
    const [cx, cz] = centroid(b.fp);
    const bb = bbox(b.fp);
    recs.push({ b, idx, st, roof, plan, cx, cz, r: Math.hypot(bb[2] - bb[0], bb[3] - bb[1]) / 2 });
  });
  return { recs, env };
}

export function createRealBuildings(ctx, hidden, opts = {}) {
  const t0 = performance.now();
  const quality = ctx.quality || 'high';
  const tier = TIERS[quality] || TIERS.high;
  const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
  const shotMode = params.has('shot');
  const nearOff = params.get('bnear') === '0';
  const radius = Number(params.get('bradius')) || opts.radius || tier.radius;
  const arrays = createArrays(quality, ctx.renderer);
  const material = createBuildingMaterial(arrays, { detail: tier.detail, fakeReflection: 0.62 });
  const depthMat = createShellDepthMaterial(arrays);

  const { recs } = planAll(ctx, hidden, { lite: quality === 'low' });
  // parked cars on the parking structures' decks: their own instanced layer (?cars=0 leaves them out, for A/B checks)
  const stallLines = [];
  const cars = params.get('cars') === '0' ? null : createParkedCars(ctx, parkedCars(recs, stallLines), { quality, lines: stallLines });
  // ---- shell ----
  const g = new Geo();
  const lite = quality === 'low';
  for (const r of recs) addShell(g, r.b, r.idx, r.st, r.plan, r.roof, { lite });
  // downtown skyline outside the box: shells only
  for (const s of ctx.world.meta.skyline || []) {
    let base = Infinity;
    for (const [x, z] of s.fp) base = Math.min(base, ctx.heightAt(x, z));
    const b = { id: s.id, kind: 'commercial', fp: s.fp, base, eave: base + s.height, top: base + s.height, roof: 'flat', campus: false };
    const st = styleFor(b);
    st.cls = 3;
    const roof = roofFor(b, st);
    const plan = planBuilding(b, -1, st, null);
    addShell(g, b, -1, st, plan, roof, { lite });
  }
  const shellTris = g.tris;
  const shellGeo = g.build();
  const mesh = new THREE.Mesh(shellGeo, material);
  mesh.name = 'buildings';
  mesh.castShadow = true; mesh.receiveShadow = true;
  mesh.customDepthMaterial = depthMat;
  mesh.frustumCulled = false; // one mesh over the whole map
  let lastHour = -1e9;
  mesh.onBeforeRender = () => {
    const t = performance.now();
    if (t - lastHour > 500) { lastHour = t; if (ctx.renoHours) HOUR.value = ctx.renoHours(); }
  };
  ctx.scene.add(mesh);
  const group = new THREE.Group();
  group.name = 'buildings-near';
  ctx.scene.add(group);

  // ---- near tiles ----
  const tiles = new Map();
  for (const r of recs) {
    const k = Math.floor(r.cx / TILE) + ',' + Math.floor(r.cz / TILE);
    let t = tiles.get(k);
    if (!t) tiles.set(k, (t = { key: k, i: Math.floor(r.cx / TILE), j: Math.floor(r.cz / TILE), recs: [], mesh: null, job: null, tris: 0 }));
    t.recs.push(r);
  }
  const vis = arrays.visData;
  const SHADOW_NEAR = 70; // near tiles closer than this cast their own (detailed) shadow; farther ones leave it to the shell
  const setVis = (t, on) => {
    const v = on ? (t.casts ? 255 : 128) : 0;
    for (const r of t.recs) if (r.idx >= 0) vis[r.idx] = v;
    arrays.vis.needsUpdate = true;
  };
  const tileDist = (t, x, z) => {
    const x0 = t.i * TILE, z0 = t.j * TILE;
    const dx = Math.max(x0 - x, 0, x - (x0 + TILE)), dz = Math.max(z0 - z, 0, z - (z0 + TILE));
    return Math.hypot(dx, dz);
  };
  const stats = { shellTris, nearTris: 0, nearTiles: 0, buildings: recs.length, buildMs: 0, quality, radius, layersPhoto: 0 };
  const finish = (t) => {
    const geo = t.job.g.build();
    t.mesh = new THREE.Mesh(geo, material);
    t.mesh.castShadow = !!t.casts; t.mesh.receiveShadow = true;
    t.mesh.name = 'buildings-near:' + t.key;
    t.tris = t.job.g.tris;
    t.prot = t.job.prot;
    t.job = null;
    group.add(t.mesh);
    setVis(t, true);
    stats.nearTris += t.tris; stats.nearTiles++;
  };
  const drop = (t) => {
    if (t.mesh) { group.remove(t.mesh); t.mesh.geometry.dispose(); stats.nearTris -= t.tris; stats.nearTiles--; t.mesh = null; setVis(t, false); }
    t.job = null;
  };
  const step = (t, deadline) => {
    if (!t.job) t.job = { g: new Geo(), k: 0, prot: [] };
    const j = t.job;
    while (j.k < t.recs.length) {
      const r = t.recs[j.k++];
      try { j.prot.push(...buildNear(j.g, r.b, r.idx, r.st, r.plan, r.roof, { lite, frames: quality === 'high' })); } catch (e) { console.error('[real/buildings] near', r.b.id, e); }
      if (deadline && performance.now() > deadline) return false;
    }
    finish(t);
    return true;
  };
  let lastX = NaN, lastZ = NaN;
  let queue = [];
  function update(x, z) {
    cars?.update();
    if (nearOff || curRadius <= 0) { if (curRadius <= 0) for (const t of tiles.values()) if (t.mesh) drop(t); return; }
    const moved = !(Math.abs(x - lastX) < 4 && Math.abs(z - lastZ) < 4);
    if (moved) {
      lastX = x; lastZ = z;
      queue = [];
      for (const t of tiles.values()) {
        const d = tileDist(t, x, z);
        const casts = d < SHADOW_NEAR;
        if (t.mesh && casts !== !!t.casts) { t.casts = casts; t.mesh.castShadow = casts; setVis(t, true); }
        else t.casts = casts;
        if (d < curRadius) { if (!t.mesh) queue.push([d, t]); }
        else if (d > curRadius + 50) drop(t);
      }
      queue.sort((a, c) => a[0] - c[0]);
    }
    if (!queue.length) return;
    const tb = performance.now();
    const deadline = shotMode ? 0 : tb + tier.budgetMs;
    while (queue.length) {
      const t = queue[0][1];
      if (t.mesh) { queue.shift(); continue; }
      const done = step(t, deadline);
      if (done) queue.shift();
      if (deadline && performance.now() > deadline) break;
    }
    stats.buildMs += performance.now() - tb;
  }

  // photographed maps from lane T1 (most used layers first); stays on placeholders where an id is missing
  const loadMaterials = (resolve) => {
    const order = ['brick', 'historicBrick', 'stucco', 'membrane', 'shingle', 'castStone', 'concrete', 'precast', 'siding', 'glass', 'metalPanel', 'granite']
      .map((k) => LAYERS.findIndex((l) => l.key === k)).filter((i) => i >= 0);
    for (let i = 0; i < LAYERS.length; i++) if (!order.includes(i)) order.push(i);
    return loadPhotographed(arrays, resolve, order).then((n) => { stats.layersPhoto = n; return n; });
  };
  if (opts.resolveMaterial && !opts.deferMaterials) loadMaterials(opts.resolveMaterial).catch((e) => console.warn('[real/buildings] materials', e));
  let curRadius = radius;
  const setQuality = (q) => {
    const t = TIERS[q]; if (!t) return;
    curRadius = Number(params.get('bradius')) || t.radius;
    material.userData.uniforms.uDetail.value = t.detail;
    cars?.setQuality(q);
    lastX = NaN; // re-plan the near set on the next update
  };

  stats.initMs = Math.round(performance.now() - t0);
  if (typeof window !== 'undefined') window.__realBuildings = { stats, tiles, recs, arrays, material };
  return {
    mesh,
    nightUniform: NIGHT,
    update,
    stats,
    entrances: [],
    material,
    loadMaterials,
    setQuality,
    cars,
    protrusions: () => [...tiles.values()].flatMap((t) => t.prot || []),
    dispose() {
      for (const t of tiles.values()) drop(t);
      cars?.dispose();
      ctx.scene.remove(mesh); ctx.scene.remove(group);
      shellGeo.dispose(); material.dispose(); depthMat.dispose();
      arrays.albedo.dispose(); arrays.normal.dispose(); arrays.vis.dispose();
    },
  };
}

// ---- lane T4 entry (docs/real/CONTRACT.md): register(ctx) -> { createBuildings(hidden) } ----
// Photographed maps come from lane T1's registry: each material's userData.realMaterial carries its URLs per tier and
// tileMeters. They load in one global loader job after Play; until then the layers keep their placeholders.
function urlsOf(spec, tier) {
  if (!spec) return null;
  const u = spec.urls?.[tier] || spec.urls || spec;
  const pick = (...ks) => { for (const k of ks) if (typeof u?.[k] === 'string') return u[k]; return null; };
  const color = pick('color', 'map', 'albedo', 'baseColor');
  if (!color) return null;
  return { color, normal: pick('normal', 'normalMap'), orm: pick('orm', 'ORM', 'arm') , tileMeters: spec.tileMeters };
}

export function register(ctx) {
  return {
    createBuildings(hidden) {
      const reg = ctx.real?.materials;
      let built = null;
      const resolveFor = (tier) => async (id) => {
        const m = reg?.get?.(id);
        const spec = m?.userData?.realMaterial;
        if (!spec) return null;
        if (spec.readyPromise && !spec.urls) { try { await spec.readyPromise; } catch { /* keep placeholder */ } }
        const urls = urlsOf(spec, tier);
        if (urls?.tileMeters && built) {
          const i = LAYERS.findIndex((l) => l.id === id);
          if (i >= 0) built.material.userData.uniforms.uLS.value[i] = 1 / urls.tileMeters;
        }
        return urls;
      };
      built = createRealBuildings(ctx, hidden, { deferMaterials: true });
      const loader = ctx.real?.loader;
      if (loader?.enqueue && reg) {
        loader.enqueue({ load: (tier) => built.loadMaterials(resolveFor(tier || ctx.quality)) })
          .catch((e) => console.warn('[real/buildings] materials stay on placeholders:', e?.message || e));
      }
      ctx.events?.addEventListener?.('quality', (e) => built.setQuality?.(e.detail?.quality));
      return built;
    },
  };
}
