// T6 test scene: a few lit boxes, a paved ground with lawn, trees, lamp posts and a person-sized shape, lit by the
// `real` light rig. URL: ?time=13.5&weather=0&quality=high&view=3|15|40|trees|sky&ao=0
import * as THREE from 'three';
import { createRealLight } from '../rig.js';

const P = new URLSearchParams(location.search);
const quality = ['high', 'medium', 'low'].includes(P.get('quality')) ? P.get('quality') : 'high';
const renderer = new THREE.WebGLRenderer({ antialias: quality === 'high', preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(innerWidth < innerHeight ? 72 : 60, innerWidth / innerHeight, 0.3, 30000);
const events = new EventTarget();
const hours = P.has('time') ? Number(P.get('time')) : 13.5;
// a December date like the game would show in the stills
const date = new Date(Date.UTC(2026, 11, 3, 20, 0, 0));

function canvasTex(w, h, draw, srgb = true, rep = 1) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); draw(g, w, h);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 8; return t;
}
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const brick = canvasTex(512, 512, (g, w, h) => {
  g.fillStyle = '#b9b2a6'; g.fillRect(0, 0, w, h);
  const bh = 16, bw = 48;
  for (let y = 0; y < h; y += bh) for (let x = -bw; x < w; x += bw) {
    const o = (y / bh) % 2 ? bw / 2 : 0; const r = 120 + rnd() * 50, gg = 52 + rnd() * 22, b = 40 + rnd() * 18;
    g.fillStyle = `rgb(${r|0},${gg|0},${b|0})`; g.fillRect(x + o + 1.5, y + 1.5, bw - 3, bh - 3);
  }
});
const sandstone = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#c9b48e'; g.fillRect(0, 0, w, h); for (let i = 0; i < 3000; i++) { const v = 170 + rnd() * 50; g.fillStyle = `rgba(${v|0},${(v*0.9)|0},${(v*0.7)|0},0.25)`; g.fillRect(rnd()*w, rnd()*h, 3, 3); } g.fillStyle = '#9d8a6a'; for (let y = 0; y < h; y += 64) g.fillRect(0, y, w, 2); });
const paving = canvasTex(512, 512, (g, w, h) => { g.fillStyle = '#a9a59d'; g.fillRect(0, 0, w, h); for (let i = 0; i < 9000; i++) { const v = 140 + rnd() * 60; g.fillStyle = `rgba(${v|0},${v|0},${(v*0.96)|0},0.25)`; g.fillRect(rnd()*w, rnd()*h, 2, 2); } g.fillStyle = '#6f6b64'; for (let y = 0; y < h; y += 128) g.fillRect(0, y, w, 2); for (let x = 0; x < w; x += 128) g.fillRect(x, 0, 2, h); }, true, 30);
const lawn = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#4f6b2c'; g.fillRect(0, 0, w, h); for (let i = 0; i < 8000; i++) { g.fillStyle = `rgba(${(50+rnd()*60)|0},${(80+rnd()*60)|0},${(25+rnd()*25)|0},0.5)`; g.fillRect(rnd()*w, rnd()*h, 1, 3); } }, true, 40);
const leaves = canvasTex(256, 256, (g, w, h) => { g.clearRect(0, 0, w, h); for (let i = 0; i < 900; i++) { g.fillStyle = `rgb(${(40+rnd()*40)|0},${(70+rnd()*50)|0},${(20+rnd()*20)|0})`; g.beginPath(); g.ellipse(rnd()*w, rnd()*h, 4 + rnd()*5, 2 + rnd()*3, rnd()*3, 0, 7); g.fill(); } });

const M = {
  brick: new THREE.MeshStandardMaterial({ map: brick, roughness: 0.88 }),
  sand: new THREE.MeshStandardMaterial({ map: sandstone, roughness: 0.8 }),
  pave: new THREE.MeshStandardMaterial({ map: paving, roughness: 0.92 }),
  lawn: new THREE.MeshStandardMaterial({ map: lawn, roughness: 1 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x1c2833, roughness: 0.06, metalness: 0.9 }),
  metal: new THREE.MeshStandardMaterial({ color: 0x3a3d40, roughness: 0.45, metalness: 0.8 }),
  bark: new THREE.MeshStandardMaterial({ color: 0x5a4a3a, roughness: 0.95 }),
  leaf: new THREE.MeshStandardMaterial({ map: leaves, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.8 }),
  cloth: new THREE.MeshStandardMaterial({ color: 0x2e4a7a, roughness: 0.85 }),
  skin: new THREE.MeshStandardMaterial({ color: 0xc08a68, roughness: 0.6 }),
  jeans: new THREE.MeshStandardMaterial({ color: 0x3b4a63, roughness: 0.9 }),
  white: new THREE.MeshStandardMaterial({ color: 0xd8d8d2, roughness: 0.7 }),
};
const add = (geo, mat, x, y, z, cast = true) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = cast; m.receiveShadow = true; scene.add(m); return m; };
// ground: paving plaza with lawn around
const ground = add(new THREE.PlaneGeometry(2000, 2000).rotateX(-Math.PI / 2), M.lawn, 0, 0, 0, false);
lawn.repeat.set(400, 400);
const plaza = add(new THREE.PlaneGeometry(60, 80).rotateX(-Math.PI / 2), M.pave, 0, 0.02, 0, false);
paving.repeat.set(12, 16);
// a brick hall with sandstone trim and recessed windows
function hall(x, z, w, d, h, rot = 0) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rot; scene.add(g);
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), M.brick); body.position.y = h / 2; g.add(body);
  const base = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 1.0, d + 0.3), M.sand); base.position.y = 0.5; g.add(base);
  const corn = new THREE.Mesh(new THREE.BoxGeometry(w + 0.6, 0.5, d + 0.6), M.sand); corn.position.y = h + 0.1; g.add(corn);
  for (let fl = 0; fl < Math.floor(h / 3.6); fl++) for (let i = 0; i < Math.floor(w / 3.2); i++) {
    const wx = -w / 2 + 1.6 + i * 3.2;
    const rec = new THREE.Mesh(new THREE.BoxGeometry(1.3, 2.0, 0.3), M.glass); rec.position.set(wx, 2.4 + fl * 3.6, d / 2 - 0.1); g.add(rec);
    const sill = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.15, 0.35), M.sand); sill.position.set(wx, 1.35 + fl * 3.6, d / 2 + 0.1); g.add(sill);
  }
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}
hall(-6, -32, 30, 14, 14);
hall(26, -6, 14, 22, 11, -Math.PI / 2);
add(new THREE.BoxGeometry(2, 2, 2), M.sand, -4, 1, 6);
add(new THREE.BoxGeometry(1.2, 0.45, 4), M.white, 4, 0.45, 2); // bench block
add(new THREE.CylinderGeometry(0.35, 0.35, 1.0, 20), M.metal, 6, 0.5, 6); // bin
// person-sized shape
function person(x, z, col) {
  const g = new THREE.Group(); g.position.set(x, 0, z); scene.add(g);
  const legs = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.7, 4, 12), M.jeans); legs.position.set(0, 0.55, 0); legs.scale.x = 1.6; g.add(legs);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.5, 4, 12), col); torso.position.set(0, 1.25, 0); torso.scale.x = 1.4; g.add(torso);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 20, 14), M.skin); head.position.set(0, 1.68, 0); g.add(head);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
}
person(0, 0, M.cloth); person(2.5, -4, M.white); person(-9, 9, M.cloth);
// trees (trunk + alpha-tested leaf cards)
const leafGeo = new THREE.PlaneGeometry(2.4, 2.4);
function tree(x, z, s = 1) {
  const g = new THREE.Group(); g.position.set(x, 0, z); scene.add(g);
  const t = new THREE.Mesh(new THREE.CylinderGeometry(0.18 * s, 0.3 * s, 6 * s, 10), M.bark); t.position.y = 3 * s; g.add(t);
  for (let i = 0; i < 70; i++) {
    const c = new THREE.Mesh(leafGeo, M.leaf);
    const a = rnd() * 6.28, r = rnd() * 3.2 * s, y = 5 * s + rnd() * 4 * s;
    c.position.set(Math.cos(a) * r, y, Math.sin(a) * r); c.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3); g.add(c);
  }
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
}
tree(-12, 4, 1.1); tree(10, 14, 1); tree(-16, -14, 1.2); tree(14, -18, 0.9); tree(-2, 22, 1.15);
for (let i = 0; i < 30; i++) tree(-150 + rnd() * 300, -60 - rnd() * 200, 0.8 + rnd() * 0.6); // a far grove for the far cascade
// lamp posts: heads named like the world lamps so the night light finds them by itself
const lampPos = [[-7, 0], [7, -10], [7, 12], [-8, 18], [-14, -10], [16, 2]];
const heads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.25, 12, 8), new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffc07a, emissiveIntensity: 0 }), lampPos.length);
heads.name = 'lamp-heads';
lampPos.forEach(([x, z], i) => { heads.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, 4.2, z)); add(new THREE.CylinderGeometry(0.07, 0.1, 4.2, 8), M.metal, x, 2.1, z); });
scene.add(heads);

const ctx = {
  scene, renderer, camera, events, quality,
  heightAt: () => 0, normalAt: () => new THREE.Vector3(0, 1, 0),
  renoNow: () => date, renoHours: () => hours, weatherLive: false,
};
const light = createRealLight(ctx);
light.setTimeOverride(hours);
light.setWeatherOverride({ code: Number(P.get('weather') || 0), cloud: P.has('cloud') ? Number(P.get('cloud')) : undefined });
if (P.get('ao') === '0') light.setAO(false);
if (P.get('ao') === 'debug') light.setAO('debug');

const views = {
  3: [[1.2, 1.7, 3.2], [-0.5, 1.2, -2]],
  15: [[8, 4, 16], [-2, 3, -18]],
  40: [[30, 16, 38], [-4, 4, -16]],
  trees: [[-4, 1.7, 12], [-12, 1.5, 0]],
  sky: [[0, 1.7, 10], [-20, 12, -40]],
  far: [[0, 40, 120], [0, 0, -120]],
};
const v = views[P.get('view') || '15'] || views[15];
camera.position.fromArray(v[0]); camera.lookAt(new THREE.Vector3().fromArray(v[1]));
const focus = new THREE.Vector3(0, 0, 0);
let last = performance.now(), frames = 0;
function frame() {
  const now = performance.now(); const dt = Math.min(0.1, (now - last) / 1000); last = now;
  heads.material.emissiveIntensity = (light.getState().nightFactor > 0.2 ? 4 : 0);
  light.update(dt, focus);
  light.render(scene, camera);
  frames++;
  if (frames === 4) { window.__ready = true; document.getElementById('hud').textContent = `t=${hours} w=${P.get('weather') || 0} q=${quality} exp=${renderer.toneMappingExposure.toFixed(2)}`; }
  if (!P.has('still') || frames < 4) requestAnimationFrame(frame);
}
frame();
window.__light = light;
