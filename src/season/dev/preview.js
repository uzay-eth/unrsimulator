// Stand-alone preview page for capturing stills of Santa's sleigh, reindeer team, and gift box.
// Opened as /src/season/dev/preview.html for screenshots. Not imported by the game build; zero external requests.
// Query params: night=0..1, dist=<m from sleigh, default 40>, gift=fall|ground|off, far=1 (500 m away).
import * as THREE from 'three';
import { createSantaVisual, createGiftVisual } from '../model.js';

const params = new URLSearchParams(window.location.search);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

const nightRaw = Number(params.get('night'));
const night = Number.isFinite(nightRaw) ? clamp(nightRaw, 0, 1) : 0;
const isFar = params.get('far') === '1';
const distRaw = Number(params.get('dist'));
const camDist = isFar ? 500 : (Number.isFinite(distRaw) && distRaw > 1 ? distRaw : 40);
const giftParam = (params.get('gift') || 'ground').toLowerCase();
const giftMode = ['fall', 'ground', 'off'].includes(giftParam) ? giftParam : 'ground';
const focusGift = params.has('gift') && giftMode !== 'off' && !params.has('dist') && !params.has('far');

// Interpolate sky, fog, and scene lights between clear winter day and moonlit night.
const daySky = new THREE.Color(0x6ea6e6);
const nightSky = new THREE.Color(0x091329);
const skyColor = daySky.clone().lerp(nightSky, night);

const scene = new THREE.Scene();
scene.background = skyColor;
scene.fog = new THREE.FogExp2(skyColor.getHex(), 0.0011);

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.5, 2500);
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05 + night * 0.15;
document.body.appendChild(renderer.domElement);

const hemiSky = new THREE.Color(0xb8d4f5).lerp(new THREE.Color(0x5272a8), night);
const hemiGround = new THREE.Color(0x6d6a5c).lerp(new THREE.Color(0x282d38), night);
const hemi = new THREE.HemisphereLight(hemiSky, hemiGround, 1.05 - night * 0.50);
scene.add(hemi);

const sunColor = new THREE.Color(0xfff1d6).lerp(new THREE.Color(0xb8cef2), night);
const sun = new THREE.DirectionalLight(sunColor, 1.65 - night * 1.05);
sun.position.set(220, 240, 20);
scene.add(sun);

// Large ground plane for horizon context.
const groundGeo = new THREE.PlaneGeometry(2400, 2400);
groundGeo.rotateX(-Math.PI / 2);
const groundMat = new THREE.MeshLambertMaterial({ color: 0x768574 });
const ground = new THREE.Mesh(groundGeo, groundMat);
scene.add(ground);

// Simple grey boxes as campus-scale buildings around the flight circle.
const bldgMat = new THREE.MeshLambertMaterial({ color: 0x8d939e });
const bldgGeos = [];
const buildingSpecs = [
  [-55, -45, 36, 18, 24],
  [48, -32, 42, 24, 28],
  [-28, 42, 30, 15, 26],
  [70, 52, 46, 22, 32],
  [-110, 15, 38, 20, 40],
  [115, -75, 34, 16, 28],
  [12, -110, 52, 26, 26],
  [-85, -115, 32, 14, 24],
  [95, 110, 40, 19, 30],
  [-35, 118, 44, 21, 22],
];
for (const [bx, bz, bw, bh, bd] of buildingSpecs) {
  const g = new THREE.BoxGeometry(bw, bh, bd);
  bldgGeos.push(g);
  const m = new THREE.Mesh(g, bldgMat);
  m.position.set(bx, bh * 0.5, bz);
  scene.add(m);
}

// Santa flies a 150 m radius circle at 60 m height, plus a gift box.
const CIRCLE_R = 150;
const CIRCLE_Y = 60;
const ANG_SPEED = 10 / CIRCLE_R; // ~10 m/s along the circle
const LOOP_TURN = -0.02 * Math.PI * 2; // heading change over 2 % of a clockwise circle

const santa = createSantaVisual({ quality: 'high' });
const gift = createGiftVisual({ quality: 'high' });
scene.add(santa.root, gift.root);
gift.root.visible = giftMode !== 'off';

const pose = { x: 0, y: CIRCLE_Y, z: 0, heading: 0, turn: LOOP_TURN };
const camPos = { x: 0, y: 0, z: 0 };
const giftPos = { x: 0, y: 0, z: 0 };
const lookAt = new THREE.Vector3();

function evalSantaPose(tSec, out) {
  // Clockwise circle in XZ: angle increases so Santa passes across (0, 60, -150) heading +X at t = 0.
  const theta = tSec * ANG_SPEED;
  const x = Math.sin(theta) * CIRCLE_R;
  const z = -Math.cos(theta) * CIRCLE_R;
  const dx = Math.cos(theta);
  const dz = Math.sin(theta);
  out.x = x;
  out.y = CIRCLE_Y;
  out.z = z;
  out.heading = Math.atan2(dx, dz);
  out.turn = LOOP_TURN;
}

function updateCameraAndGift(tSec) {
  evalSantaPose(tSec, pose);
  const fwdX = Math.sin(pose.heading);
  const fwdZ = Math.cos(pose.heading);
  const sideX = Math.cos(pose.heading);
  const sideZ = -Math.sin(pose.heading);

  if (focusGift) {
    if (giftMode === 'fall') {
      giftPos.x = 0;
      giftPos.y = 18;
      giftPos.z = 0;
      gift.update(giftPos, 0.45, tSec, night);
      camPos.x = 7.2;
      camPos.y = 19.6;
      camPos.z = 9.4;
      lookAt.set(0, 19.8, 0);
    } else {
      giftPos.x = 0;
      giftPos.y = 0;
      giftPos.z = 0;
      gift.update(giftPos, 1.0, tSec, night);
      camPos.x = 7.8;
      camPos.y = 3.4;
      camPos.z = 11.2;
      lookAt.set(0, 2.7, 0);
    }
  } else {
    // Place camera at exact 3D distance `camDist` from the sleigh seat.
    let ox, oy, oz;
    if (camDist >= 300) {
      // Broadside silhouette view against the sky from campus elevation.
      ox = sideX * 0.94 + fwdX * 0.30;
      oy = -0.10;
      oz = sideZ * 0.94 + fwdZ * 0.30;
    } else {
      // Front-3/4 close-up showing Santa, sleigh, sack, reindeer, red nose, and night trail.
      ox = sideX * 0.76 + fwdX * 0.56;
      oy = 0.22;
      oz = sideZ * 0.76 + fwdZ * 0.56;
    }
    const len = Math.hypot(ox, oy, oz) || 1;
    camPos.x = pose.x + (ox / len) * camDist;
    camPos.y = Math.max(4, pose.y + (oy / len) * camDist);
    camPos.z = pose.z + (oz / len) * camDist;
    const lead = camDist >= 300 ? 7.5 : 5.8;
    lookAt.set(pose.x + fwdX * lead, pose.y + 0.35, pose.z + fwdZ * lead);

    if (giftMode === 'fall') {
      giftPos.x = pose.x + fwdX * 4.5 - sideX * 3.5;
      giftPos.y = pose.y - 7.0;
      giftPos.z = pose.z + fwdZ * 4.5 - sideZ * 3.5;
      gift.update(giftPos, 0.42, tSec, night);
    } else if (giftMode === 'ground') {
      giftPos.x = pose.x;
      giftPos.y = 0;
      giftPos.z = pose.z;
      gift.update(giftPos, 1.0, tSec, night);
    }
  }

  camera.position.set(camPos.x, camPos.y, camPos.z);
  camera.lookAt(lookAt);
  santa.update(pose, tSec, night, camPos);
}

// Pre-warm the sleigh's night trail buffer along the 150 m circle so Frame 1 already has a curved trail.
const warmStart = -4.5;
for (let i = 0; i < 45; i++) {
  const tw = warmStart + i * 0.1;
  evalSantaPose(tw, pose);
  santa.update(pose, tw, night, camPos);
}

// Render Frame 1 and signal readiness for automated stills.
updateCameraAndGift(0);
renderer.render(scene, camera);
window.__santaPreviewReady = true;

let startMs = performance.now();
let rafId = 0;
function tick(nowMs) {
  rafId = requestAnimationFrame(tick);
  const tSec = (nowMs - startMs) * 0.001;
  updateCameraAndGift(tSec);
  renderer.render(scene, camera);
}
rafId = requestAnimationFrame(tick);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

window.addEventListener('pagehide', () => {
  cancelAnimationFrame(rafId);
  santa.dispose();
  gift.dispose();
  groundGeo.dispose();
  groundMat.dispose();
  bldgMat.dispose();
  for (const g of bldgGeos) g.dispose();
  renderer.dispose();
});
