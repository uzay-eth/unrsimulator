// T2 test scene for the `real` people and mounts (dev only; not part of the game build).
// /src/real/people/sandbox/?view=line|close|crowd|ride|face|horse  &t=<seconds to simulate before the still>
import * as THREE from 'three';
import { setAssetRoot, loadIndex, loadPerson } from '../assets.js';
import { Person } from '../person.js';
import { RealBike } from '../bike.js';
import { RealHorse } from '../horse.js';
import { BROOM_METRICS } from '../../../fly/broom.js';
import { addHairFins } from '../hairfins.js';

setAssetRoot('/');
const P = new URLSearchParams(location.search);
const view = P.get('view') || 'line';
const info = document.getElementById('info');

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9cc3e6);
scene.fog = new THREE.Fog(0xb8d0e6, 60, 260);
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 500);
const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x6b5a45, 1.1); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1dc, 3.2); sun.position.set(-18, 30, 12);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -25, right: 25, top: 25, bottom: -25, near: 1, far: 90 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
scene.add(sun);
// plain paving-like ground (a placeholder: T1/T5 own the real materials)
const cv = document.createElement('canvas'); cv.width = cv.height = 256;
const g2 = cv.getContext('2d'); g2.fillStyle = '#9c968c'; g2.fillRect(0, 0, 256, 256);
for (let i = 0; i < 4000; i++) { const v = 130 + Math.random() * 40; g2.fillStyle = `rgb(${v},${v - 4},${v - 10})`; g2.fillRect(Math.random() * 256, Math.random() * 256, 2, 2); }
g2.strokeStyle = '#7d776e'; g2.lineWidth = 2; for (let i = 0; i <= 256; i += 64) { g2.beginPath(); g2.moveTo(i, 0); g2.lineTo(i, 256); g2.moveTo(0, i); g2.lineTo(256, i); g2.stroke(); }
const gt = new THREE.CanvasTexture(cv); gt.wrapS = gt.wrapT = THREE.RepeatWrapping; gt.repeat.set(80, 80); gt.colorSpace = THREE.SRGBColorSpace; gt.anisotropy = 8;
const ground = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), new THREE.MeshStandardMaterial({ map: gt, roughness: 0.95 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);

const ctx = { quality: P.get('q') || 'high', scene, camera, renderer };
const actors = [];
window.__sandbox = { scene, camera, renderer, actors, THREE, ctx };

async function addPerson(id, x, z, heading, state, opts = {}) {
  const asset = await loadPerson(ctx, id);
  const ix = await loadIndex(ctx);
  const strides = {};
  for (const [k, v] of Object.entries(ix.index.anims[asset.meta.g])) if (v.stride) strides[k] = v.stride;
  const p = new Person(asset, { strides, seed: actors.length + 1, backpack: actors.length % 2 ? 0x24303f : null, ...opts });
  p.object.position.set(x, 0, z);
  p.object.rotation.y = heading;
  scene.add(p.object);
  const a = { p, state: { speed: 0, grounded: true, ...state }, move: opts.move || null };
  actors.push(a);
  return a;
}

async function build() {
  const ix = await loadIndex(ctx);
  const ids = ix.index.people.map((q) => q.id);
  if (view === 'line') {
    ids.forEach((id, i) => addPerson(id, (i - (ids.length - 1) / 2) * 0.9, 0, 0, {}));
    camera.position.set(0, 1.5, 9.5); camera.lookAt(0, 0.95, 0);
  } else if (view === 'face') {
    ids.slice(0, 8).forEach((id, i) => addPerson(id, (i - 3.5) * 0.7, 0, 0, {}));
    camera.position.set(0, 1.62, 3.2); camera.lookAt(0, 1.45, 0);
  } else if (view === 'states') {
    const S = [
      ['m04', { speed: 0 }], ['f08', { speed: 1.3 }], ['m12', { speed: 3.6 }], ['f12', { speed: 7.2 }],
      ['m17', { grounded: false, vy: 3 }], ['f17', { emote: 'sit', emoteT: 2 }], ['m09', { emote: 'wave', emoteT: 0.9 }], ['f04', { emote: 'cheer', emoteT: 1.2 }],
    ];
    S.forEach(([id, st], i) => addPerson(id, (i - 3.5) * 1.3, 0, Math.PI / 2 * 0.0 - 0.6, st));
    camera.position.set(1.5, 1.6, 8.5); camera.lookAt(0, 0.9, 0);
  } else if (view === 'crowd') {
    let n = 0;
    for (let i = 0; i < 40; i++) {
      const id = ids[i % ids.length];
      const x = (Math.sin(i * 12.9898) * 43758.5453 % 1) * 24 - 12, z = -(i * 0.9) + 4;
      const walking = i % 3 !== 0;
      addPerson(id, x, z, (i * 2.4) % (Math.PI * 2), walking ? { speed: 1.2 + (i % 5) * 0.08 } : {}, { move: walking, idleClip: ['idle', 'talk', 'phone', 'look'][i % 4], walkClip: i % 2 ? 'walk' : 'walk2' });
      n++;
    }
    camera.position.set(0, 1.7, 9); camera.lookAt(0, 1.2, -10);
  } else if (view === 'ride') {
    const bike = new RealBike(ctx, null); const horse = new RealHorse(ctx, null);
    const ab = await addPerson('m12', -1.2, 0, Math.PI / 2, { speed: Number(P.get('bv') || 4), mode: 'bike' });
    ab.p.object.add(bike.object); ab.mount = bike;
    const ah = await addPerson('f08', 1.8, 0, Math.PI / 2, { speed: Number(P.get('hv') || 0), mode: 'horse' });
    ah.p.object.add(horse.object); ah.mount = horse;
    const as = await addPerson('f17', 4.6, 0, Math.PI / 2, { emote: 'sit', emoteT: 2 });
    // broom seat (T7's metrics) with a plain stick standing in for their broom
    const ab2 = await addPerson('m09', 8.6, 0, Math.PI / 2, { mode: 'broom', grounded: false });
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.9, 8), new THREE.MeshStandardMaterial({ color: 0x6b4a2b }));
    stick.rotation.x = Math.PI / 2 - 0.08; stick.position.set(0, 0.84, 0.05); ab2.p.object.add(stick);
    ab2.p.object.position.y = 0.6; ab2.broom = true;
    // bench sit: a bench seat 0.45 m high right behind
    const bench = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.06, 0.42), new THREE.MeshStandardMaterial({ color: 0x7a5a3a }));
    bench.position.set(10.6 + 0.0, 0.42, 0); bench.rotation.y = Math.PI / 2; scene.add(bench);
    const abn = await addPerson('f12', 10.6 - 0.3, 0, Math.PI / 2, { emote: 'sit', emoteT: 2 }); abn.p.benchH = 0.45;
    const ar = await addPerson('m04', 6.2, 0, Math.PI / 2, { emote: P.get('emote') || 'sit', emoteT: 2, raw: true });
    camera.position.set(4.6, 1.6, 9.5); camera.lookAt(4.6, 0.9, 0);
  } else if (view === 'hero') {
    // three people at 3 m and one close face, with the hero extras (hair shells) like the player gets
    const ids3 = (P.get('ids') || 'f03,m04,f08').split(',');
    for (const [i, id] of ids3.entries()) {
      const a = await addPerson(id, (i - 1) * 0.95, 0, 0.25 * (i - 1), {});
      if (!P.has('nofins')) addHairFins(a.p);
    }
    camera.fov = 40; camera.updateProjectionMatrix();
    camera.position.set(0, 1.55, -3.0); camera.lookAt(0, 1.05, 0);
  } else if (view === 'face2') {
    const a = await addPerson(P.get('id') || 'f03', 0, 0, 0.2, {});
    if (!P.has('nofins')) addHairFins(a.p);
    camera.fov = 30; camera.updateProjectionMatrix();
    camera.position.set(0.15, 1.6, -1.25); camera.lookAt(0, 1.5, 0);
  } else if (view === 'close') {
    await addPerson(P.get('id') || 'm04', 0, 0, Math.PI, { speed: Number(P.get('v') || 0) });
    camera.position.set(0.9, 1.7, -3.0); camera.lookAt(0, 1.0, 0);
  }
}

let simT = Number(P.get('t') || 3);
const clock = new THREE.Clock();
function step(dt) {
  for (const a of actors) {
    if (a.mount) { a.mount.update(dt, a.state); a.p.ride = a.mount.rideFor(a.p); }
    if (a.broom) a.p.ride = { apply: (p) => p.poseBroom(p.object, BROOM_METRICS) };
    if (a.state.raw) { a.p.wSit = 0; }
    a.p.update(dt, a.state);
    if (a.move && a.state.speed > 0) {
      const h = a.p.object.rotation.y;
      a.p.object.position.x += -Math.sin(h) * a.state.speed * dt;
      a.p.object.position.z += -Math.cos(h) * a.state.speed * dt;
    }
  }
}
build().then(() => {
  // let late adds land, then simulate fixed time
  setTimeout(() => {
    for (let i = 0; i < simT * 30; i++) step(1 / 30);
    info.textContent = `view=${view} actors=${actors.length} tris=${renderer.info.render.triangles}`;
    window.__ready = true;
  }, 1500);
}).catch((e) => { info.textContent = 'ERROR ' + e.message; console.error(e); window.__ready = true; });
function loop() {
  const dt = Math.min(clock.getDelta(), 0.05);
  if (!P.has('still')) step(dt);
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}
loop();
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
