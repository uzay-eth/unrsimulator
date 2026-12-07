import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { PALETTE } from '../../../atmosphere/palette.js';
import { LANDMARKS_A } from './index.js';
import { createSandboxMaterialRegistry } from './sandbox-materials.js';
import { extrudeFootprint, analyzeFootprint } from './arch.js';

const params = new URLSearchParams(location.search);
const targetId = params.get('id') || LANDMARKS_A[0].id;
const anglePreset = params.get('angle') || 'hero';
const camOverride = params.get('cam');
const distMult = Number(params.get('dist')) || 1.0;
if (params.get('nohud') === '1') document.getElementById('hud').style.display = 'none';

const HERO_DIRS = {
  'morrill-hall':        [0.21, 0.14, 0.98],
  'mackay-mines':        [0.20, 0.14, 0.98],
  'the-quad':            [0.21, 0.10, 0.98],
  'manzanita-lake':      [0.82, 0.30, 0.68],
  'lincoln-hall':        [0.21, 0.16, 0.98],
  'manzanita-hall':      [0.95, 0.18, 0.30],
  'frandsen-humanities': [0.98, 0.16, -0.20],
  'thompson-building':   [0.98, 0.16, -0.21],
  'mackay-science':      [-0.98, 0.16, 0.21],
  'palmer-engineering':  [-0.98, 0.16, 0.21],
  'clark-administration':[-0.21, 0.16, -0.98],
  'jones-center':        [0.98, 0.16, -0.20],
  'virginia-street-gym': [-0.03, 0.18, 1.00],
};

async function main() {
  const [worldResp, terrainResp] = await Promise.all([
    fetch('/data/world.json'),
    fetch('/data/terrain.bin'),
  ]);
  const world = await worldResp.json();
  const terrainU16 = new Uint16Array(await terrainResp.arrayBuffer());
  const tMeta = world.meta.terrain;

  function heightAt(x, z) {
    const fx = (x - tMeta.x0) / tMeta.cell;
    const fz = (z - tMeta.z0) / tMeta.cell;
    const ix = Math.max(0, Math.min(tMeta.nx - 2, Math.floor(fx)));
    const iz = Math.max(0, Math.min(tMeta.nz - 2, Math.floor(fz)));
    const tx = Math.max(0, Math.min(1, fx - ix));
    const tz = Math.max(0, Math.min(1, fz - iz));
    const s = (i, j) => {
      const v = terrainU16[j * tMeta.nx + i];
      return v === 65535 ? 0 : tMeta.base + v * tMeta.scale;
    };
    return (s(ix, iz) * (1 - tx) + s(ix + 1, iz) * tx) * (1 - tz)
         + (s(ix, iz + 1) * (1 - tx) + s(ix + 1, iz + 1) * tx) * tz;
  }

  const buildingById = new Map(world.buildings.map(b => [b.id, b]));
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x5288cc);
  scene.fog = new THREE.Fog(0x7fb0e0, 260, 850);

  const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.25, 1600);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;

  scene.add(new THREE.HemisphereLight(0xd4e8ff, 0x8b7b66, 0.78));
  const sun = new THREE.DirectionalLight(0xfff4de, 2.35);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 5;
  sun.shadow.camera.far = 360;
  sun.shadow.camera.left = -80;
  sun.shadow.camera.right = 80;
  sun.shadow.camera.top = 80;
  sun.shadow.camera.bottom = -80;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.025;
  scene.add(sun);
  scene.add(sun.target);

  const colliders = [];
  const matRegistry = createSandboxMaterialRegistry();
  const ctx = {
    THREE,
    renderer,
    scene,
    camera,
    world,
    heightAt,
    normalAt: () => new THREE.Vector3(0, 1, 0),
    building: id => buildingById.get(id) || null,
    findPlace: t => world.places.find(p => (p.name || '').toLowerCase().includes(t.toLowerCase())) || null,
    addCollider: c => colliders.push(c),
    real: { materials: matRegistry, loader: { enqueue: () => Promise.resolve(), idle: () => Promise.resolve() } },
    materials: matRegistry,
    palette: PALETTE,
    quality: 'high',
  };

  const navEl = document.getElementById('nav');
  for (const lm of LANDMARKS_A) {
    const a = document.createElement('a');
    a.href = `?id=${encodeURIComponent(lm.id)}`;
    a.textContent = lm.id;
    if (lm.id === targetId) a.className = 'active';
    navEl.appendChild(a);
  }

  let totalCalls = 0, totalTris = 0;
  const built = new Map();
  for (const lm of LANDMARKS_A) {
    const obj = lm.build(ctx);
    built.set(lm.id, obj);
    if (obj?.userData?.stats) {
      totalCalls += obj.userData.stats.drawCalls;
      totalTris += obj.userData.stats.triangles;
    }
  }

  const entry = LANDMARKS_A.find(l => l.id === targetId) || LANDMARKS_A[0];
  const obj = built.get(entry.id);
  if (obj) scene.add(obj);
  if (entry.id === 'the-quad') {
    if (built.get('morrill-hall')) scene.add(built.get('morrill-hall'));
    if (built.get('mackay-mines')) scene.add(built.get('mackay-mines'));
  }

  const box = new THREE.Box3();
  if (obj) box.setFromObject(obj);
  if (box.isEmpty()) box.set(new THREE.Vector3(-20, 0, -20), new THREE.Vector3(20, 20, 20));
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());

  // Local terrain patch
  const patchHalf = Math.max(110, Math.max(size.x, size.z) * 1.4);
  const tGeo = new THREE.PlaneGeometry(patchHalf * 2, patchHalf * 2, 70, 70);
  tGeo.rotateX(-Math.PI / 2);
  const pos = tGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const wx = center.x + pos.getX(i), wz = center.z + pos.getZ(i);
    pos.setXYZ(i, wx, heightAt(wx, wz), wz);
  }
  tGeo.computeVertexNormals();
  const tMesh = new THREE.Mesh(tGeo, matRegistry.get('lawn'));
  tMesh.receiveShadow = true;
  scene.add(tMesh);

  if (entry.id === 'manzanita-lake') {
    const lakeArea = world.areas.find(a => a.id === 'r3750573');
    if (lakeArea) {
      const hs = lakeArea.ring.map(([x, z]) => heightAt(x, z)).sort((a, b) => a - b);
      const wy = hs[Math.floor(hs.length * 0.3)] + 0.15;
      const wg = extrudeFootprint(lakeArea.ring, wy - 1.5, wy, lakeArea.holes);
      const wm = new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: 0x325e74, roughness: 0.14, metalness: 0.18 }));
      wm.receiveShadow = true;
      scene.add(wm);
    }
  }

  const heroDir = HERO_DIRS[entry.id] || [0.3, 0.2, 0.95];
  // Position afternoon Reno sun slightly angled to hero face so reveals, brackets & cornices cast crisp diagonal shadows!
  const sideX = heroDir[2], sideZ = -heroDir[0];
  sun.position.set(
    center.x + heroDir[0] * 75 + sideX * 52,
    center.y + 82,
    center.z + heroDir[2] * 75 + sideZ * 52
  );
  sun.target.position.copy(center);

  const radius = Math.max(size.x, size.y * 1.35, size.z, 16) * 0.54;
  if (camOverride) {
    const nums = camOverride.split(',').map(Number);
    if (nums.length === 6 && nums.every(Number.isFinite)) {
      camera.position.set(nums[0], nums[1], nums[2]);
      controls.target.set(nums[3], nums[4], nums[5]);
    }
  } else if (anglePreset === 'statue' && entry.id === 'mackay-mines') {
    const mb = buildingById.get('w354410110');
    const mFrame = analyzeFootprint(mb.fp, [0.20, 0.98]);
    const [sx, sz] = mFrame.toWorld(0, 24.70);
    const [cx, cz] = mFrame.toWorld(2.2, 30.2);
    const sgy = heightAt(sx, sz);
    camera.position.set(cx, sgy + 4.0, cz);
    controls.target.set(sx, sgy + 3.85, sz);
  } else {
    const presets = {
      hero:    { dir: heroDir, d: radius * 2.15 },
      close3m: { dir: [heroDir[0] * 0.95 + sideX * 0.35, 0.05, heroDir[2] * 0.95 + sideZ * 0.35], d: Math.max(11.5, size.z * 0.55 + 4.5) },
      mid15m:  { dir: [heroDir[0] * 0.92 + sideX * 0.38, 0.10, heroDir[2] * 0.92 + sideZ * 0.38], d: radius * 1.65 },
      far40m:  { dir: [heroDir[0] * 0.95 - sideX * 0.28, 0.16, heroDir[2] * 0.95 - sideZ * 0.28], d: Math.max(44, radius * 2.6) },
      north:   { dir: [-heroDir[0], 0.12, -heroDir[2]], d: radius * 2.15 },
      rear:    { dir: [-heroDir[0], 0.12, -heroDir[2]], d: radius * 2.15 },
      side:    { dir: [sideX, 0.16, sideZ], d: radius * 2.05 },
      side34:  { dir: [heroDir[0] * 0.72 + sideX * 0.68, 0.14, heroDir[2] * 0.72 + sideZ * 0.68], d: radius * 2.15 },
    };
    const p = presets[anglePreset] || presets.hero;
    const v = p.dir;
    const vl = Math.hypot(v[0], v[1], v[2]) || 1;
    const dist = p.d * distMult;
    const cx = center.x + (v[0] / vl) * dist;
    const cz = center.z + (v[2] / vl) * dist;
    const gy = heightAt(cx, cz);
    camera.position.set(cx, Math.max(gy + 2.4, center.y + (v[1] / vl) * dist), cz);
    controls.target.set(center.x, center.y + size.y * 0.04, center.z);
  }
  controls.update();

  const stats = obj?.userData?.stats || { drawCalls: 0, triangles: 0, materials: [] };
  document.getElementById('title').textContent = `${entry.name} (${entry.id}) — T3a REAL`;
  document.getElementById('stats').textContent =
    `Calls: ${stats.drawCalls} | Tris: ${stats.triangles.toLocaleString()} | Mats: ${(stats.materials || []).join(', ')} | All T3a: ${totalCalls} calls, ${totalTris.toLocaleString()} tris`;

  window.__stats = { id: entry.id, ...stats, totalCalls, totalTris, colliders: colliders.length };

  renderer.render(scene, camera);
  requestAnimationFrame(() => {
    renderer.render(scene, camera);
    requestAnimationFrame(() => {
      renderer.render(scene, camera);
      window.__shotReady = true;
    });
  });

  function animate() {
    requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
  }
  animate();
}

main().catch(err => {
  console.error(err);
  document.getElementById('title').textContent = 'Error: ' + err.message;
});
