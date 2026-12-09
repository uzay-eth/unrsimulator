// Dev-only visual sandbox for the seven Christmas wardrobe pieces on the realistic Rocketbox people.
// Not an entry of the production build.
// Views: ?view=lineup|gameplay|hats|details|all16|night  &angle=front|back|side  &lod=0|1  &nohud=1
import * as THREE from 'three';
import { setAssetRoot, loadIndex, loadPerson } from '../real/people/assets.js';
import { Person } from '../real/people/person.js';
import { addHairFins } from '../real/people/hairfins.js';
import { mountAccessories, setAccessoryLod, applyWearShader, ACCESSORY_BUDGET } from './mount.js';

setAssetRoot('/');
const P = new URLSearchParams(location.search);
const view = P.get('view') || 'lineup';
const angle = P.get('angle') || 'front';
const startLod = Number(P.get('lod') || 0);
const noHud = P.has('nohud');

const host = document.getElementById('canvas-host');
const hud = document.getElementById('hud');
const badge = document.getElementById('badge');
if (noHud) {
  hud.style.display = 'none';
  badge.style.display = 'none';
}

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
host.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const isNight = view === 'night';
scene.background = new THREE.Color(isNight ? 0x162238 : 0x9cc3e6);
scene.fog = new THREE.Fog(isNight ? 0x162238 : 0xb8d0e6, 50, 220);

const camera = new THREE.PerspectiveCamera(44, innerWidth / innerHeight, 0.1, 300);

const hemi = new THREE.HemisphereLight(isNight ? 0x3b5280 : 0xcfe3ff, isNight ? 0x1a1e28 : 0x6b5a45, isNight ? 0.55 : 1.15);
scene.add(hemi);

const sun = new THREE.DirectionalLight(isNight ? 0x8ea9db : 0xfff1dc, isNight ? 0.85 : 3.0);
sun.position.set(-10, 22, 14);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 65 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.02;
scene.add(sun);

// Fill light from front-right so both front and back faces read cleanly in inspection stills.
const fill = new THREE.DirectionalLight(isNight ? 0xffc88a : 0xdce8ff, isNight ? 0.65 : 0.75);
fill.position.set(12, 8, -14);
scene.add(fill);

// Simple paved winter ground plane.
const cv = document.createElement('canvas');
cv.width = cv.height = 256;
const g2 = cv.getContext('2d');
g2.fillStyle = isNight ? '#3d4554' : '#a7a49e';
g2.fillRect(0, 0, 256, 256);
for (let i = 0; i < 3000; i++) {
  const v = (isNight ? 55 : 145) + Math.random() * 32;
  g2.fillStyle = `rgb(${v},${v},${v + 4})`;
  g2.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
}
g2.strokeStyle = isNight ? '#2b3240' : '#858079';
g2.lineWidth = 2;
for (let i = 0; i <= 256; i += 64) {
  g2.beginPath(); g2.moveTo(i, 0); g2.lineTo(i, 256);
  g2.moveTo(0, i); g2.lineTo(256, i); g2.stroke();
}
const gt = new THREE.CanvasTexture(cv);
gt.wrapS = gt.wrapT = THREE.RepeatWrapping;
gt.repeat.set(60, 60);
gt.colorSpace = THREE.SRGBColorSpace;
gt.anisotropy = 8;
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(180, 180),
  new THREE.MeshStandardMaterial({ map: gt, roughness: 0.94 }),
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const ctx = { quality: 'high', scene, camera, renderer };
const actors = [];

async function addActor(id, x, z, heading, acc, opts = {}) {
  const [asset, ix] = await Promise.all([loadPerson(ctx, id), loadIndex(ctx)]);
  const strides = {};
  for (const [k, v] of Object.entries(ix.index.anims[asset.meta.g])) if (v.stride) strides[k] = v.stride;
  const p = new Person(asset, {
    quality: 'high',
    strides,
    seed: actors.length + 1,
    backpack: opts.backpack ?? null,
    look: opts.look ?? null,
    ...opts,
  });
  addHairFins(p);
  p.object.position.set(x, 0, z);
  p.object.rotation.y = heading;
  scene.add(p.object);
  p.update(0, { speed: 0, grounded: true });
  mountAccessories(p, acc);
  if (startLod) {
    p.setLOD(startLod);
    setAccessoryLod(p, startLod);
  }
  const actor = { id, p, acc: [...acc], state: { speed: 0, grounded: true, ...opts.state } };
  actors.push(actor);
  return actor;
}

const headingForAngle = (a) => (a === 'back' ? 0 : a === 'side' ? Math.PI * 0.45 : Math.PI);

async function build() {
  const h = headingForAngle(angle);
  if (view === 'lineup' || view === 'night') {
    const specs = [
      ['m04', ['santa-hat', 'sweater-ugly', 'gloves-red', 'elf-shoes'], 0x3b4452],
      ['f08', ['snow-beanie', 'sweater-nordic', 'gloves-red', 'elf-shoes'], 0x3b4452],
      ['m18', ['antlers', 'sweater-ugly', 'gloves-red', 'elf-shoes'], null],
      ['f04', ['santa-hat', 'sweater-nordic', 'elf-shoes'], null],
      ['f12', ['snow-beanie', 'sweater-ugly', 'gloves-red'], 0x3b4452],
      ['m10', ['antlers', 'sweater-nordic', 'gloves-red', 'elf-shoes'], 0x3b4452],
    ];
    for (let i = 0; i < specs.length; i++) {
      const [id, acc, bp] = specs[i];
      await addActor(id, (i - (specs.length - 1) / 2) * 1.05, 0, h, acc, { backpack: bp });
    }
    camera.position.set(0, 1.38, 5.4);
    camera.lookAt(0, 0.96, 0);
  } else if (view === 'gameplay') {
    // Third-person gameplay distance: camera 5.5 m behind the player (wearing backpack + full Christmas set).
    await addActor('m12', 0, 0, 0, ['santa-hat', 'sweater-ugly', 'gloves-red', 'elf-shoes'], { backpack: 0x3b4452 });
    await addActor('f08', -1.45, -0.8, 0.35, ['snow-beanie', 'sweater-nordic', 'gloves-red', 'elf-shoes'], { backpack: 0x3b4452 });
    await addActor('f04', 1.45, -0.9, -0.4, ['antlers', 'sweater-ugly', 'gloves-red', 'elf-shoes'], { backpack: 0x3b4452 });
    const dist = Number(P.get('dist') || 5.5);
    camera.fov = 50;
    camera.updateProjectionMatrix();
    camera.position.set(0, 2.05, dist);
    camera.lookAt(0, 1.05, -0.4);
  } else if (view === 'hats') {
    // Close-up of all 3 hats across challenging hairstyles: curly m04, long f08, high bun f04, bald m18.
    const specs = [
      ['m04', ['santa-hat']],
      ['f08', ['snow-beanie']],
      ['f04', ['antlers']],
      ['m18', ['santa-hat']],
      ['m04', ['antlers']],
      ['f04', ['snow-beanie']],
    ];
    for (let i = 0; i < specs.length; i++) {
      const [id, acc] = specs[i];
      await addActor(id, (i - (specs.length - 1) / 2) * 0.72, 0, h, acc);
    }
    camera.fov = 34;
    camera.updateProjectionMatrix();
    camera.position.set(0, 1.66, 3.0);
    camera.lookAt(0, 1.56, 0);
  } else if (view === 'details') {
    // Close-up on gloves, elf shoes, Nordic sweater, and Ugly sweater on short-sleeve and long-sleeve bodies.
    const part = P.get('part') || 'shoes';
    if (part === 'shoes') {
      const specs = [
        ['m04', ['elf-shoes']],
        ['f08', ['elf-shoes']],
        ['f13', ['elf-shoes']],
        ['m12', ['elf-shoes']],
        ['f01', ['elf-shoes']],
      ];
      for (let i = 0; i < specs.length; i++) {
        await addActor(specs[i][0], (i - 2) * 0.65, 0, Math.PI - 0.35, specs[i][1]);
      }
      camera.fov = 34;
      camera.updateProjectionMatrix();
      camera.position.set(0.3, 0.34, 2.05);
      camera.lookAt(0, 0.14, 0);
    } else {
      // Sweaters + gloves close-up (front and back).
      const specs = [
        ['m04', ['sweater-nordic', 'gloves-red']],
        ['f08', ['sweater-nordic', 'gloves-red']],
        ['m09', ['sweater-ugly', 'gloves-red']],
        ['f12', ['sweater-ugly', 'gloves-red']],
      ];
      for (let i = 0; i < specs.length; i++) {
        await addActor(specs[i][0], (i - 1.5) * 0.95, 0, h, specs[i][1]);
      }
      camera.fov = 36;
      camera.updateProjectionMatrix();
      camera.position.set(0, 1.25, 2.95);
      camera.lookAt(0, 1.12, 0);
    }
  } else if (view === 'all16') {
    const ix = await loadIndex(ctx);
    const hats = ['santa-hat', 'snow-beanie', 'antlers'];
    const tops = ['sweater-nordic', 'sweater-ugly'];
    const ids = ix.index.people.map((q) => q.id);
    for (let i = 0; i < ids.length; i++) {
      const col = i % 8;
      const row = Math.floor(i / 8);
      const acc = [hats[i % hats.length], tops[i % tops.length], 'gloves-red', 'elf-shoes'];
      await addActor(ids[i], (col - 3.5) * 0.95, row * -1.4, h, acc);
    }
    camera.fov = 42;
    camera.updateProjectionMatrix();
    camera.position.set(0, 1.85, 6.2);
    camera.lookAt(0, 0.95, -0.7);
  }
}

// Interactive HUD controls for manual inspection.
function setupHud() {
  if (noHud) return;
  const views = ['lineup', 'gameplay', 'hats', 'details', 'all16', 'night'];
  const viewSel = document.createElement('select');
  for (const v of views) {
    const o = document.createElement('option');
    o.value = v; o.textContent = v; if (v === view) o.selected = true;
    viewSel.appendChild(o);
  }
  viewSel.onchange = () => { location.search = `?view=${viewSel.value}&angle=${angle}`; };
  const lblV = document.createElement('label'); lblV.textContent = 'View '; lblV.appendChild(viewSel);
  hud.appendChild(lblV);

  for (const a of ['front', 'side', 'back']) {
    const b = document.createElement('button');
    b.textContent = a;
    b.onclick = () => {
      const h = headingForAngle(a);
      for (const act of actors) act.p.object.rotation.y = h;
    };
    hud.appendChild(b);
  }

  let curLod = startLod;
  const lodBtn = document.createElement('button');
  lodBtn.textContent = `LOD: ${curLod}`;
  lodBtn.onclick = () => {
    curLod = curLod ? 0 : 1;
    lodBtn.textContent = `LOD: ${curLod}`;
    for (const act of actors) {
      act.p.setLOD(curLod);
      setAccessoryLod(act.p, curLod);
    }
  };
  hud.appendChild(lodBtn);
}
setupHud();

window.__wardrobeSandbox = {
  scene,
  camera,
  renderer,
  actors,
  THREE,
  mountAccessories,
  setAccessoryLod,
  applyWearShader,
  ACCESSORY_BUDGET,
  getMemory: () => ({ ...renderer.info.memory }),
  getRender: () => ({ ...renderer.info.render }),
};

const clock = new THREE.Clock();
build().then(() => {
  for (let i = 0; i < 45; i++) {
    for (const act of actors) act.p.update(1 / 30, act.state);
  }
  renderer.render(scene, camera);
  const r = renderer.info.render;
  badge.textContent = `view=${view} angle=${angle} actors=${actors.length} calls=${r.calls} tris=${r.triangles}`;
  window.__ready = true;
}).catch((err) => {
  badge.textContent = 'ERROR: ' + (err?.message || err);
  console.error(err);
  window.__ready = true;
});

function loop() {
  const dt = Math.min(clock.getDelta(), 0.05);
  if (!P.has('still')) {
    for (const act of actors) act.p.update(dt, act.state);
  }
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}
loop();

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});
