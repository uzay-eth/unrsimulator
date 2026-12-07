// Frame strips for lane P (dev only): one person, a fixed speed/turn profile, frames at fixed time steps.
// /src/real/people/sandbox/strip.html?id=m17&scenario=stop|start|turn|idle|walk|run|scoop|throw  then window.__frame(t) renders time t.
// Imports only the rig (assets.js, person.js), so the same page runs on main's code for the "before" strips.
import * as THREE from 'three';
import { setAssetRoot, loadPerson, loadIndex } from '../assets.js';
import { Person } from '../person.js';

setAssetRoot('/');
const P = new URLSearchParams(location.search);
const id = P.get('id') || 'm17', scenario = P.get('scenario') || 'stop';
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(innerWidth, innerHeight); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x9cc3e6);
const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.1, 200);
scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x6b5a45, 1.1));
const sun = new THREE.DirectionalLight(0xfff1dc, 3); sun.position.set(-6, 12, 5); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6 }); scene.add(sun); scene.add(sun.target);
const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g = cv.getContext('2d');
g.fillStyle = '#9c968c'; g.fillRect(0, 0, 64, 64); g.strokeStyle = '#6d675e'; g.lineWidth = 2; g.strokeRect(0, 0, 64, 64);
const gt = new THREE.CanvasTexture(cv); gt.wrapS = gt.wrapT = THREE.RepeatWrapping; gt.repeat.set(200, 200); gt.colorSpace = THREE.SRGBColorSpace;
const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ map: gt, roughness: 0.95 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground); // 1 m tiles: slipping feet show against the grid
const ctx = { quality: 'high' };
let person = null, x = 0, heading = 0, t = 0;
const look = id === 'm17' ? { skin: 0x8a5430, hair: 0x1e1815, top: 0x1e5288, bottom: 0x7a6850, shoes: 0x9e382b } : null;
// speed and turn profile per scenario (the player's controller: damp 12/s to a stop, 9/s to the walk speed)
function profile(tt) {
  if (scenario === 'stop') return { v: tt < 1 ? 3.6 : 3.6 * Math.exp(-12 * (tt - 1)), tr: 0 };
  if (scenario === 'start') return { v: tt < 1 ? 0 : 3.6 * (1 - Math.exp(-9 * (tt - 1))), tr: 0 };
  if (scenario === 'turn') return { v: 0, tr: tt >= 1 && tt < 2.05 ? 3 : 0 };
  if (scenario === 'walk') return { v: 3.6, tr: 0 }; // the walk key, steady
  if (scenario === 'run') return { v: 7.2, tr: 0 }; // Shift, steady
  return { v: 0, tr: 0 };
}
(async () => {
  const ix = await loadIndex(ctx);
  const asset = await loadPerson(ctx, id);
  const strides = {}; for (const [k, v] of Object.entries(ix.index.anims[asset.meta.g])) if (v.stride) strides[k] = v.stride;
  person = new Person(asset, { strides, seed: 1, look, backpack: id === 'm17' ? 0x3b4452 : undefined });
  scene.add(person.object);
  for (let i = 0; i < 60; i++) person.update(1 / 60, { speed: 0, grounded: true });
  window.__ready = true;
})().catch((e) => { console.error(e); window.__ready = true; });
let shotDone = false;
window.__frame = (until) => {
  const dt = 1 / 60;
  while (t < until) {
    const { v, tr } = profile(t);
    // one-shots start at 1 s, standing
    if (!shotDone && t >= 1 && (scenario === 'scoop' || scenario === 'throw')) { shotDone = true; person.playOneShot(scenario, {}); }
    x += v * dt; heading += tr * dt;
    person.object.position.set(0, 0, -x); person.object.rotation.y = heading;
    person.update(dt, { speed: v, grounded: true, turnRate: tr });
    t += dt;
  }
  const px = 0, pz = -x;
  // the throw raises the hand above the head: frame higher and wider so it stays in the picture
  if (scenario === 'throw') { camera.position.set(px + 4.4, 1.6, pz - 0.6); camera.lookAt(px, 1.1, pz); }
  else { camera.position.set(px + 3.4, 1.35, pz - 0.6); camera.lookAt(px, 0.85, pz); }
  sun.position.set(px - 6, 12, pz + 5); sun.target.position.set(px, 0, pz);
  renderer.render(scene, camera);
  return renderer.domElement.toDataURL('image/jpeg', 0.85);
};
