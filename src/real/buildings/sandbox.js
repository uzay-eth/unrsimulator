// Lane T4 test scene (used until T0's real/base registration lands, and for lane stills afterwards).
// The classic sky, terrain, roads and trees for context; ordinary buildings from this lane; landmarks hidden (their
// footprints stay empty) unless &landmarks=1. URL: ?cam=x,y,z,lx,ly,lz[&camrel] &time=13.5 &quality=high|medium|low
// &shot (render, then set window.__shotReady) &bnear=0 (shell only) &bradius=metres
import * as THREE from 'three';
import { loadWorld, makeHeightAt } from '../../world/data.js';
import { setOrigin } from '../../world/geo.js';
import { PALETTE } from '../../atmosphere/palette.js';
import { createAtmosphere } from '../../atmosphere/index.js';
import { buildGroundTexture, createTerrain } from '../../world/terrain.js';
import { createRoads, createWater } from '../../world/roads.js';
import { createTrees } from '../../world/trees.js';
import { LANDMARKS } from '../../landmarks/index.js';
import { createRealBuildings } from './index.js';

const params = new URLSearchParams(location.search);
const quality = ['high', 'medium', 'low'].includes(params.get('quality')) ? params.get('quality') : 'high';
const info = document.getElementById('info');
const renderer = new THREE.WebGLRenderer({ antialias: quality === 'high', preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(innerWidth < innerHeight ? 72 : 60, innerWidth / innerHeight, 0.3, 30000);
const events = new EventTarget();
const time = params.has('time') ? Number(params.get('time')) : 13.5;

const { world, terrain, far, treesBuf } = await loadWorld((f, l) => { info.textContent = l + ' ' + Math.round(f * 100) + '%'; });
setOrigin(world.meta.origin);
const heightAt = makeHeightAt(terrain, far);
const P = PALETTE;
const mats = {};
const mk = (k, o = {}) => (mats[k] = new THREE.MeshStandardMaterial({ color: P[k] ?? 0xcccccc, roughness: 0.85, metalness: 0, ...o }));
for (const k of ['brick', 'brickDark', 'sandstone', 'concrete', 'concreteWarm', 'stucco', 'trim', 'roofFlat', 'roofTile', 'grass', 'dirt', 'path', 'asphalt']) mk(k);
mk('glass', { roughness: 0.15, metalness: 0.3 }); mk('glassDark', { roughness: 0.12, metalness: 0.35 });
mk('metal', { roughness: 0.4, metalness: 0.6 }); mk('roofMetal', { roughness: 0.5, metalness: 0.4 });
mk('water', { roughness: 0.08, metalness: 0.2 }); mk('unrBlue'); mk('unrSilver', { roughness: 0.4, metalness: 0.5 });
const byId = new Map(world.buildings.map((b) => [b.id, b]));
const ctx = {
  THREE, renderer, scene, camera, world, heightAt, farGrid: far, materials: mats, palette: P, quality, isMobile: false, events,
  building: (id) => byId.get(id) || null,
  renoHours: () => time, renoNow: () => new Date(), nightFactor: () => 0, weatherLive: false,
  addCollider() {}, collision: { solidAt: () => false, topUnder: () => -Infinity }, waterAt: () => false,
  findPlace: (t) => world.places.find((p) => p.name.toLowerCase().includes(String(t).toLowerCase())) || null,
  normalAt(x, z) { const e = 1; return new THREE.Vector3(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize(); },
};
const atmosphere = createAtmosphere(ctx);
atmosphere.setTimeOverride(time);
if (params.has('weather')) atmosphere.setWeatherOverride({ code: Number(params.get('weather')) });
const tex = buildGroundTexture(world, P, world.meta.bounds, 2, renderer);
const coreRect = { minX: -520, maxX: 504, minZ: -1080, maxZ: 968 };
const coreTex = buildGroundTexture(world, P, coreRect, 0.5, renderer);
const terr = createTerrain(ctx, tex, { tex: coreTex, rect: coreRect });
createRoads(ctx); createWater(ctx);
const hidden = new Set();
for (const L of LANDMARKS) {
  for (const id of L.replaces || []) hidden.add(id);
  if (L.find?.name) for (const b of world.buildings) if (b.name && b.name.toLowerCase() === L.find.name.toLowerCase()) hidden.add(b.id);
  if (params.get('landmarks') === '1') { try { const o = L.build(ctx); if (o) scene.add(o); } catch (e) { console.warn(e); } }
}
const t0 = performance.now();
// &pbr=1: lane T1's photographed sets from /real/pbr/<tier>/<id>/ (a local link to T1's worktree; not committed here)
const pbrTier = quality === 'high' ? 'high' : quality === 'medium' ? 'medium' : 'low';
const blds = createRealBuildings(ctx, hidden, params.get('pbr') === '1' ? { resolveMaterial: async (id) => {
  const base = `/real/pbr/${pbrTier}/${id}/`;
  const ok = await fetch(base + 'color.webp', { method: 'HEAD' }).then((r) => r.ok && (r.headers.get('content-type') || '').includes('image')).catch(() => false);
  return ok ? { color: base + 'color.webp', normal: base + 'normal.webp', orm: base + 'orm.webp' } : null;
} } : {});
const trees = createTrees(ctx, treesBuf);
let camPos = new THREE.Vector3(140, 0, 470), look = new THREE.Vector3(160, 0, 590);
if (params.has('cam')) {
  const v = params.get('cam').split(',').map(Number);
  if (params.has('camrel')) { v[1] += heightAt(v[0], v[2]); v[4] += heightAt(v[3], v[5]); }
  camPos.set(v[0], v[1], v[2]); look.set(v[3], v[4], v[5]);
} else { camPos.y = heightAt(camPos.x, camPos.z) + 2; look.y = heightAt(look.x, look.z) + 8; }
camera.position.copy(camPos); camera.lookAt(look);
const focus = camPos.clone().lerp(look, 0.4);
let frames = 0, last = performance.now();
function frame() {
  const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
  terr.update?.(focus.x, focus.z); trees.update?.(focus.x, focus.z); blds.update(focus.x, focus.z);
  atmosphere.update(dt, focus);
  const st = atmosphere.getState();
  blds.nightUniform.value = Math.min(1, Math.max(0, (0.06 - st.sunDir.y) / 0.16));
  renderer.render(scene, camera);
  frames++;
  const s = blds.stats;
  info.textContent = `shell ${s.shellTris} near ${s.nearTris} tiles ${s.nearTiles} | calls ${renderer.info.render.calls} tris ${renderer.info.render.triangles} | init ${s.initMs} ms`;
  window.__stats = { shellTris: s.shellTris, nearTris: s.nearTris, nearTiles: s.nearTiles, calls: renderer.info.render.calls, tris: renderer.info.render.triangles, initMs: s.initMs, buildMs: Math.round(s.buildMs), photo: s.layersPhoto };
  if (params.has('shot') && frames > 4 && (params.get('pbr') !== '1' || blds.stats.layersPhoto > 0)) { window.__shotReady = true; return; }
  requestAnimationFrame(frame);
}
console.log('buildings ready', Math.round(performance.now() - t0), 'ms');
frame();
