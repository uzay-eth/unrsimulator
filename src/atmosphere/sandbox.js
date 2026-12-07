// Visual sandbox for testing src/atmosphere/ (sky, solar light, shadows, weather, palette)
// and src/avatar/ (character customization, walk/run/jump/bike animations) standalone.

import * as THREE from 'three';
import { createAtmosphere } from './index.js';
import { PALETTE } from './palette.js';
import { createAvatar, LOOK_OPTIONS, DEFAULT_LOOK } from '../avatar/index.js';
import { EMOTES } from '../../shared/protocol.js';

const params = new URLSearchParams(location.search);
const initialTime = params.has('time') ? Number(params.get('time')) : 15.8;
const initialWeather = params.has('weather') ? Number(params.get('weather')) : 0;
const initialCam = params.get('cam') || 'quad';
const emoteParam = params.get('emote') || null;
const emoteTParam = params.has('emoteT') ? Number(params.get('emoteT')) : 0.9;
const quality = params.get('quality') === 'low' ? 'low' : 'high';
const hideHud = params.get('hud') === '0' || params.has('shot');
const dateStr = params.get('date') || '2026-12-01T12:00:00Z';
const simDate = new Date(dateStr);

const hud = document.getElementById('hud');
if (hideHud && hud) hud.style.display = 'none';

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: params.has('shot'),
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality === 'low' ? 1.25 : 2));
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.2, 20000);

const events = new EventTarget();
let timeHours = Number.isFinite(initialTime) ? initialTime : 15.8;

// Mock Engine ctx matching docs/ENGINE-API.md
const ctx = {
  THREE,
  config: { TITLE: 'UNR Simulator' },
  renderer,
  scene,
  camera,
  world: {
    meta: {
      origin: { lat: 39.5442, lon: -119.8164, elev0: 1370 },
    },
  },
  palette: PALETTE,
  quality,
  isMobile: quality === 'low',
  events,
  renoNow: () => simDate,
  renoHours: () => timeHours,
};

const atmosphere = createAtmosphere(ctx);
atmosphere.setTimeOverride(timeHours);
atmosphere.setWeatherOverride({ code: initialWeather });

// ============================================================================
// Mock high-desert Nevada campus quad scene using PALETTE
// ============================================================================
const mat = (hex, roughness = 0.85, metalness = 0.04) =>
  new THREE.MeshStandardMaterial({ color: hex, roughness, metalness });

// Surrounding high-desert terrain with gentle Sierra/Peavine foothill ridges in the distance
const terrainGeo = new THREE.PlaneGeometry(3600, 3600, 96, 96);
terrainGeo.rotateX(-Math.PI * 0.5);
const pos = terrainGeo.attributes.position;
const colArr = new Float32Array(pos.count * 3);
const cGrassDry = new THREE.Color(PALETTE.grassDry);
const cSage = new THREE.Color(PALETTE.sage);
const cDirt = new THREE.Color(PALETTE.dirt);
const cTmp = new THREE.Color();

for (let i = 0; i < pos.count; i++) {
  const x = pos.getX(i);
  const z = pos.getZ(i);
  const r = Math.hypot(x, z);
  let y = -0.08;
  if (r > 95) {
    const t = Math.min(1, (r - 95) / 650);
    // Peavine-style ridges to the west/northwest (-x, -z) & rolling desert foothills
    const westBias = Math.max(0.2, 0.7 - x / 1600 - z / 2200);
    const ridge =
      (Math.sin(x * 0.0045 + 0.6) * Math.cos(z * 0.004 - 0.3) * 0.5 + 0.5) * 145 +
      (Math.sin(x * 0.011 - z * 0.009) * 0.5 + 0.5) * 42;
    y += t * t * ridge * westBias;
  }
  pos.setY(i, y);

  const n = Math.sin(x * 0.025) * Math.cos(z * 0.025) * 0.5 + 0.5;
  cTmp.copy(cGrassDry).lerp(cSage, n * 0.65).lerp(cDirt, Math.min(1, Math.max(0, (y - 12) / 90)) * 0.7);
  colArr[i * 3] = cTmp.r;
  colArr[i * 3 + 1] = cTmp.g;
  colArr[i * 3 + 2] = cTmp.b;
}
terrainGeo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
terrainGeo.computeVertexNormals();
const terrain = new THREE.Mesh(
  terrainGeo,
  new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0.0 }),
);
terrain.receiveShadow = true;
scene.add(terrain);

// Irrigated Quad lawn oasis
const lawn = new THREE.Mesh(new THREE.BoxGeometry(80, 0.16, 110), mat(PALETTE.grass, 0.92));
lawn.position.set(0, -0.08, -10);
lawn.receiveShadow = true;
scene.add(lawn);

// Campus concrete walkways crossing the Quad
const pathNS = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.04, 108), mat(PALETTE.path, 0.88));
pathNS.position.set(0, 0.01, -10);
pathNS.receiveShadow = true;
scene.add(pathNS);

const pathEW = new THREE.Mesh(new THREE.BoxGeometry(78, 0.04, 3.8), mat(PALETTE.path, 0.88));
pathEW.position.set(0, 0.01, -6);
pathEW.receiveShadow = true;
scene.add(pathEW);

// Weathered blue-charcoal campus road & crosswalk line
const road = new THREE.Mesh(new THREE.BoxGeometry(10, 0.05, 160), mat(PALETTE.asphalt, 0.86));
road.position.set(-46, 0.0, -10);
road.receiveShadow = true;
scene.add(road);

const roadLine = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.06, 160), mat(PALETTE.asphaltLine, 0.8));
roadLine.position.set(-46, 0.005, -10);
scene.add(roadLine);

// Manzanita-style reflective pond
const pond = new THREE.Mesh(
  new THREE.CircleGeometry(12, 28),
  new THREE.MeshStandardMaterial({ color: PALETTE.water, roughness: 0.18, metalness: 0.25 }),
);
pond.rotation.x = -Math.PI * 0.5;
pond.position.set(22, 0.04, 16);
pond.receiveShadow = true;
scene.add(pond);

// Historic UNR-inspired red-brick halls with sandstone/ivory trim & hipped roofs
function addBrickHall(x, z, w, h, d, roofColor = PALETTE.roofMetal, mainColor = PALETTE.brick) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);

  // Sandstone plinth base
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(w + 0.5, 1.4, d + 0.5), mat(PALETTE.sandstone, 0.88));
  plinth.position.y = 0.7;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  g.add(plinth);

  // Brick massing
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(mainColor, 0.84));
  body.position.y = 1.4 + h * 0.5;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  // Ivory cornice trim
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(w + 0.7, 0.55, d + 0.7), mat(PALETTE.trim, 0.82));
  cornice.position.y = 1.4 + h + 0.25;
  cornice.castShadow = true;
  cornice.receiveShadow = true;
  g.add(cornice);

  // Clean hipped roof aligned with building footprint
  const roofGeo = new THREE.ConeGeometry(Math.SQRT1_2, 4.2, 4);
  roofGeo.rotateY(Math.PI * 0.25);
  roofGeo.scale(w + 0.6, 1, d + 0.6);
  const roof = new THREE.Mesh(roofGeo, mat(roofColor, 0.74, 0.12));
  roof.position.y = 1.4 + h + 0.5 + 2.1;
  roof.castShadow = true;
  roof.receiveShadow = true;
  g.add(roof);

  // Stylized glass window bands
  const winMat = new THREE.MeshStandardMaterial({ color: PALETTE.glassDark, roughness: 0.22, metalness: 0.4 });
  for (let floor = 0; floor < Math.floor(h / 3.4); floor++) {
    const wy = 3.2 + floor * 3.3;
    const cols = Math.max(2, Math.floor(w / 4.2));
    for (let c = 0; c < cols; c++) {
      const wx = -w * 0.5 + ((c + 0.5) * w) / cols;
      const win = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.9, d + 0.16), winMat);
      win.position.set(wx, wy, 0);
      g.add(win);
    }
  }

  scene.add(g);
}

// Morrill / Mackay-inspired brick halls framing the Quad
addBrickHall(-28, -28, 22, 11.5, 14, PALETTE.roofMetal, PALETTE.brick);
addBrickHall(26, -34, 24, 10.5, 13, PALETTE.roofTile, PALETTE.brick);
addBrickHall(0, -64, 30, 12.5, 15, PALETTE.roofMetal, PALETTE.brickDark);
addBrickHall(-32, 12, 18, 9.0, 14, PALETTE.roofFlat, PALETTE.concreteWarm);

// Stylized campus deciduous trees & Sierra conifers
function addTree(x, z, type = 'broadleaf', scale = 1.0) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const trunkH = 2.6 * scale;
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18 * scale, 0.28 * scale, trunkH, 7), mat(PALETTE.trunk, 0.92));
  trunk.position.y = trunkH * 0.5;
  trunk.castShadow = true;
  trunk.receiveShadow = true;
  g.add(trunk);

  if (type === 'conifer') {
    for (let i = 0; i < 3; i++) {
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry((2.1 - i * 0.45) * scale, 3.0 * scale, 7),
        mat(PALETTE.conifer, 0.88),
      );
      cone.position.y = (2.6 + i * 1.55) * scale;
      cone.castShadow = true;
      cone.receiveShadow = true;
      g.add(cone);
    }
  } else {
    const leafHex = type === 'dry' ? PALETTE.treeLeafDry : PALETTE.treeLeaf;
    const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(2.3 * scale, 1), mat(leafHex, 0.88));
    crown.position.y = (trunkH + 1.5) * scale;
    crown.scale.set(1.1, 0.92, 1.05);
    crown.castShadow = true;
    crown.receiveShadow = true;
    g.add(crown);
  }
  scene.add(g);
}

const trees = [
  [-11, -18, 'broadleaf', 1.15],
  [12, -16, 'broadleaf', 1.05],
  [-14, 4, 'dry', 0.95],
  [16, -2, 'broadleaf', 1.1],
  [-22, -46, 'conifer', 1.35],
  [22, -52, 'conifer', 1.25],
  [-38, -14, 'conifer', 1.2],
  [36, 4, 'dry', 1.0],
  [8, 22, 'broadleaf', 1.0],
  [-18, 24, 'conifer', 1.15],
];
for (const [tx, tz, tt, ts] of trees) addTree(tx, tz, tt, ts);

// ============================================================================
// Player Avatars: walking hero, biking hero, and customization lineup
// ============================================================================
const walker = createAvatar(ctx, DEFAULT_LOOK);
walker.object.position.set(-2.2, 0.03, -4.5);
walker.object.rotation.y = Math.PI * 0.85; // facing slightly toward camera
scene.add(walker.object);

const biker = createAvatar(ctx, {
  skin: LOOK_OPTIONS.skin[1],
  hair: LOOK_OPTIONS.hair[2],
  hairStyle: 'ponytail',
  top: PALETTE.unrSilver,
  bottom: LOOK_OPTIONS.bottom[0],
  shoes: PALETTE.unrBlue,
  hat: 'cap',
});
biker.object.position.set(2.4, 0.03, -5.2);
biker.object.rotation.y = Math.PI * 0.65;
scene.add(biker.object);

// Extra customizable students for the 'avatar' lineup camera
const lineupGroup = new THREE.Group();
const lineupLooks = [
  { skin: LOOK_OPTIONS.skin[0], hair: LOOK_OPTIONS.hair[4], hairStyle: 'long', top: PALETTE.unrBlue, bottom: LOOK_OPTIONS.bottom[1], shoes: LOOK_OPTIONS.shoes[0], hat: 'none' },
  { skin: LOOK_OPTIONS.skin[2], hair: LOOK_OPTIONS.hair[0], hairStyle: 'short', top: PALETTE.unrSilver, bottom: LOOK_OPTIONS.bottom[0], shoes: LOOK_OPTIONS.shoes[2], hat: 'cap' },
  { skin: LOOK_OPTIONS.skin[4], hair: LOOK_OPTIONS.hair[0], hairStyle: 'curly', top: LOOK_OPTIONS.top[3], bottom: LOOK_OPTIONS.bottom[2], shoes: LOOK_OPTIONS.shoes[1], hat: 'beanie' },
  { skin: LOOK_OPTIONS.skin[3], hair: LOOK_OPTIONS.hair[1], hairStyle: 'bun', top: LOOK_OPTIONS.top[4], bottom: LOOK_OPTIONS.bottom[3], shoes: LOOK_OPTIONS.shoes[0], hat: 'none' },
];
const lineupAvatars = lineupLooks.map((lk, idx) => {
  const av = createAvatar(ctx, lk);
  av.object.position.set(-3.0 + idx * 1.45, 0.03, 18.0);
  av.object.rotation.y = Math.PI; // face +z toward lineup camera
  lineupGroup.add(av.object);
  return av;
});
const lineupBiker = createAvatar(ctx, {
  skin: LOOK_OPTIONS.skin[1],
  hair: LOOK_OPTIONS.hair[5],
  hairStyle: 'ponytail',
  top: PALETTE.unrBlue,
  bottom: LOOK_OPTIONS.bottom[0],
  shoes: LOOK_OPTIONS.shoes[0],
  hat: 'none',
});
lineupBiker.object.position.set(3.2, 0.03, 18.0);
lineupBiker.object.rotation.y = Math.PI * 0.72;
lineupGroup.add(lineupBiker.object);
scene.add(lineupGroup);

// Emotes showcase row (all 8 EMOTES side-by-side + single focus avatar)
const emoteGroup = new THREE.Group();
const emoteAvatars = EMOTES.map((em, idx) => {
  const av = createAvatar(ctx, {
    skin: LOOK_OPTIONS.skin[idx % LOOK_OPTIONS.skin.length],
    hair: LOOK_OPTIONS.hair[idx % LOOK_OPTIONS.hair.length],
    hairStyle: LOOK_OPTIONS.hairStyle[idx % LOOK_OPTIONS.hairStyle.length],
    top: LOOK_OPTIONS.top[idx % LOOK_OPTIONS.top.length],
    bottom: LOOK_OPTIONS.bottom[idx % LOOK_OPTIONS.bottom.length],
    shoes: LOOK_OPTIONS.shoes[idx % LOOK_OPTIONS.shoes.length],
    hat: LOOK_OPTIONS.hat[idx % LOOK_OPTIONS.hat.length],
  });
  av.object.position.set(-5.6 + idx * 1.6, 0.03, 34.0);
  av.object.rotation.y = Math.PI; // face +z toward emote camera
  emoteGroup.add(av.object);
  return { name: em, av };
});
scene.add(emoteGroup);

// Dedicated follow-cam rear bike test actor standing on open sunlit concrete/grass
const rearBiker = createAvatar(ctx, DEFAULT_LOOK);
rearBiker.object.position.set(0.0, 0.03, -24.0);
rearBiker.object.rotation.y = 0; // facing -z
scene.add(rearBiker.object);

// Part E verification actors: student riding horse + adventurer delegated via createAvatar
const studentHorse = createAvatar(ctx, { ...DEFAULT_LOOK, style: 'student', banner: 3 });
studentHorse.object.position.set(-2.0, 0.03, -36.0);
studentHorse.object.rotation.y = Math.PI * 0.72;
scene.add(studentHorse.object);

const advDelegated = createAvatar(ctx, { ...DEFAULT_LOOK, style: 'adventurer', cls: 'warden', colorway: 0, banner: 1 });
advDelegated.object.position.set(2.0, 0.03, -36.0);
advDelegated.object.rotation.y = Math.PI * 0.85;
scene.add(advDelegated.object);

// Expose automated verification suite on window for Playwright checks
window.__sandboxVerify = () => {
  const measureDrawCalls = (av, state) => {
    const testScene = new THREE.Scene();
    const testCam = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    testCam.position.set(0, 1.5, 5);
    testCam.lookAt(0, 1.0, 0);
    testScene.add(av.object);
    av.update(0.05, state);
    renderer.info.reset();
    renderer.render(testScene, testCam);
    const calls = renderer.info.render.calls;
    testScene.remove(av.object);
    return calls;
  };

  // Measure single avatar draw calls (walk, bike, horse)
  const solo = createAvatar(ctx, DEFAULT_LOOK);
  const walkCalls = measureDrawCalls(solo, { speed: 2.0, grounded: true, mode: 'walk', t: 0.5 });
  const bikeCalls = measureDrawCalls(solo, { speed: 6.0, grounded: true, mode: 'bike', t: 0.5 });
  const horseCalls = measureDrawCalls(solo, { speed: 7.0, grounded: true, mode: 'horse', turnRate: 0.4, braking: false, t: 0.5 });
  // Leave horse mode -> verify horse disposed (back to 1 draw call)
  const postHorseWalkCalls = measureDrawCalls(solo, { speed: 0, grounded: true, mode: 'walk', t: 0.6 });
  // Style switch student -> adventurer -> student
  solo.setLook({ ...DEFAULT_LOOK, style: 'adventurer', cls: 'sage', colorway: 1, banner: 2 });
  const advCalls = measureDrawCalls(solo, { speed: 0, grounded: true, mode: 'walk', t: 0.7 });
  solo.setLook({ ...DEFAULT_LOOK, style: 'student' });
  const backToStudentCalls = measureDrawCalls(solo, { speed: 0, grounded: true, mode: 'walk', t: 0.8 });
  solo.dispose();

  // Memory & sharing test: spawn 24 remote avatars, render, dispose all 24 -> verify geometries return to baseline!
  const beforeGeos = renderer.info.memory.geometries;
  const remotes = [];
  const batchScene = new THREE.Scene();
  const batchCam = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  batchCam.position.set(0, 4, 18);
  batchCam.lookAt(0, 1, 0);
  for (let i = 0; i < 24; i++) {
    const lk = {
      skin: LOOK_OPTIONS.skin[i % LOOK_OPTIONS.skin.length],
      hair: LOOK_OPTIONS.hair[i % LOOK_OPTIONS.hair.length],
      hairStyle: LOOK_OPTIONS.hairStyle[i % LOOK_OPTIONS.hairStyle.length],
      top: LOOK_OPTIONS.top[i % LOOK_OPTIONS.top.length],
      bottom: LOOK_OPTIONS.bottom[i % LOOK_OPTIONS.bottom.length],
      shoes: LOOK_OPTIONS.shoes[i % LOOK_OPTIONS.shoes.length],
      hat: LOOK_OPTIONS.hat[i % LOOK_OPTIONS.hat.length],
    };
    const av = createAvatar(ctx, lk);
    av.object.position.set((i % 6 - 2.5) * 1.6, 0, Math.floor(i / 6) * 2.0);
    av.update(0.05, { speed: i % 3 === 0 ? 6 : 2, grounded: true, mode: i % 3 === 0 ? 'bike' : 'walk', t: i * 0.2 });
    batchScene.add(av.object);
    remotes.push(av);
  }
  renderer.info.reset();
  renderer.render(batchScene, batchCam);
  const batch24Calls = renderer.info.render.calls;
  const peakGeos = renderer.info.memory.geometries;
  for (const av of remotes) {
    batchScene.remove(av.object);
    av.dispose();
  }
  const afterGeos = renderer.info.memory.geometries;

  // Verify atmosphere.getState() exposes moonIntensity & nightFactor
  const atmState = atmosphere.getState();

  return {
    walkCalls,
    bikeCalls,
    horseCalls,
    postHorseWalkCalls,
    advCalls,
    backToStudentCalls,
    batch24Calls,
    beforeGeos,
    peakGeos,
    afterGeos,
    geosLeaked: afterGeos - beforeGeos,
    atmKeys: Object.keys(atmState),
    moonIntensity: atmState.moonIntensity,
    nightFactor: atmState.nightFactor,
  };
};

// Camera presets
let camMode = initialCam;
const focusPoint = new THREE.Vector3(0, 1.0, -5);

function applyCamera(mode) {
  camMode = mode;
  if (mode === 'west') {
    // Unobstructed panoramic view looking west-southwest across Quad toward Sierra foothills & low sun/dusk
    camera.position.set(11.5, 4.0, -9.5);
    camera.lookAt(-28, 6.2, 1.5);
    focusPoint.set(-2, 1.0, -5);
  } else if (mode === 'east') {
    // Looking east-southeast over the Quad & pond (frames the rising moon & stars cleanly!)
    camera.position.set(-10, 3.4, -10);
    camera.lookAt(24, 15.5, 4);
    focusPoint.set(0, 1.0, -5);
  } else if (mode === 'avatar') {
    // Crisp studio-lit front lineup of all hair styles, hats, tops & bicycle
    camera.position.set(0.2, 1.65, 24.4);
    camera.lookAt(0.2, 1.02, 18.0);
    focusPoint.set(0.2, 1.0, 18.0);
  } else if (mode === 'emotes') {
    // Showcase row of all 8 EMOTES from front 3/4
    camera.position.set(0.0, 1.85, 43.2);
    camera.lookAt(0.0, 1.05, 34.0);
    focusPoint.set(0.0, 1.0, 34.0);
  } else if (mode === 'emoteSingle') {
    const idx = Math.max(0, EMOTES.indexOf(emoteParam || 'wave'));
    const ex = -5.6 + idx * 1.6;
    const isPoint = emoteParam === 'point';
    camera.position.set(ex + (isPoint ? 1.8 : 0.75), 1.40, isPoint ? 36.6 : 37.3);
    camera.lookAt(ex, 0.92, 34.0);
    focusPoint.set(ex, 1.0, 34.0);
  } else if (mode === 'horsePartE') {
    camera.position.set(0.0, 1.9, -30.2);
    camera.lookAt(0.0, 1.25, -36.0);
    focusPoint.set(0.0, 1.2, -36.0);
  } else if (mode === 'bikeBehind') {
    // Exact FollowCamera geometry from src/player/camera.js: dist=6.5, pitch=0.32, target=(0, 1.45, -24), look=(0, 1.60, -24)
    const d = 6.5, p = 0.32;
    camera.fov = 60;
    camera.updateProjectionMatrix();
    camera.position.set(0, 0.03 + 1.45 + Math.sin(p) * d, -24.0 + Math.cos(p) * d);
    camera.lookAt(0, 0.03 + 1.60, -24.0);
    focusPoint.set(0, 1.0, -24.0);
  } else if (mode === 'bike') {
    // Hero 3/4 close-up of the campus commuter bike & pedaling rider
    camera.position.set(5.1, 1.32, -2.4);
    camera.lookAt(2.4, 0.90, -5.2);
    focusPoint.set(2.4, 0.9, -5.2);
  } else {
    // Hero Quad establishing shot: brick halls, lawn, pond, foothills, sky & both avatars
    camera.position.set(0.5, 4.4, 10.5);
    camera.lookAt(0.0, 4.8, -20.0);
    focusPoint.set(0, 1.0, -5);
  }
}
applyCamera(camMode);

// UI bindings
const timeRange = document.getElementById('timeRange');
const weatherSel = document.getElementById('weatherSel');
const camSel = document.getElementById('camSel');
const statsEl = document.getElementById('stats');

if (timeRange) {
  timeRange.value = String(timeHours);
  timeRange.addEventListener('input', () => {
    timeHours = Number(timeRange.value);
    atmosphere.setTimeOverride(timeHours);
  });
}
if (weatherSel) {
  weatherSel.value = String(initialWeather);
  weatherSel.addEventListener('change', () => {
    atmosphere.setWeatherOverride({ code: Number(weatherSel.value) });
  });
}
if (camSel) {
  camSel.value = camMode;
  camSel.addEventListener('change', () => applyCamera(camSel.value));
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const frozenShot = params.has('shot');
let simT = 1.25;
let frameCount = 0;

function tick(dt) {
  simT += dt;

  // Animate hero walker in a gentle mid-stride / walking loop
  if (!frozenShot) {
    const a = simT * 0.45;
    walker.object.position.set(-4.5 + Math.cos(a) * 3.0, 0.03, -6.5 + Math.sin(a) * 3.0);
    walker.object.rotation.y = -a;
    walker.update(dt, { speed: 2.8, vy: 0, grounded: true, mode: 'walk', running: false, t: simT });
  } else {
    // Crisp expressive hero stride pose for static screenshots
    walker.update(0.28, { speed: 3.2, vy: 0, grounded: true, mode: 'walk', running: false, t: 1.4 });
  }

  // Animate biking hero smoothly pedaling
  biker.update(frozenShot ? 0.16 : dt, { speed: 6.2, vy: 0, grounded: true, mode: 'bike', running: false, t: simT });

  // Animate lineup poses (idle, walk, run, jump, bike)
  lineupAvatars[0].update(frozenShot ? 0.016 : dt, { speed: 0, vy: 0, grounded: true, mode: 'walk', running: false, t: simT });
  lineupAvatars[1].update(frozenShot ? 0.24 : dt, { speed: 2.6, vy: 0, grounded: true, mode: 'walk', running: false, t: simT });
  lineupAvatars[2].update(frozenShot ? 0.22 : dt, { speed: 6.0, vy: 0, grounded: true, mode: 'walk', running: true, t: simT });
  lineupAvatars[3].update(frozenShot ? 0.16 : dt, { speed: 2.0, vy: 2.5, grounded: false, mode: 'walk', running: false, t: simT });
  lineupBiker.update(frozenShot ? 0.16 : dt, { speed: 6.4, vy: 0, grounded: true, mode: 'bike', running: false, t: simT });
  rearBiker.update(frozenShot ? 0.16 : dt, { speed: 6.4, vy: 0, grounded: true, mode: 'bike', running: false, t: simT });
  studentHorse.update(frozenShot ? 0.08 : dt, { speed: 7.5, vy: 0, grounded: true, mode: 'horse', running: false, turnRate: 0.35, braking: false, t: simT });
  advDelegated.update(frozenShot ? 0.08 : dt, { speed: 0, vy: 0, grounded: true, mode: 'walk', running: false, t: simT });

  const emotePeaks = { wave: 0.72, cheer: 0.80, sit: 1.20, dance: 0.65, point: 0.90, shrug: 0.85, clap: 0.78, laugh: 0.85 };
  for (const { name, av } of emoteAvatars) {
    const et = frozenShot ? (emoteParam === name && params.has('emoteT') ? emoteTParam : (emotePeaks[name] ?? 0.9)) : (simT % 2.4);
    av.update(frozenShot ? 0.016 : dt, { speed: 0, vy: 0, grounded: true, mode: 'walk', running: false, t: simT, emote: name, emoteT: et });
  }

  atmosphere.update(frozenShot ? 0.05 : dt, focusPoint);
  renderer.render(scene, camera);

  const st = atmosphere.getState();
  const elevDeg = (Math.asin(Math.max(-1, Math.min(1, st.sunDir.y))) * 180) / Math.PI;
  window.__stats = {
    drawCalls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    hours: Number(st.hours.toFixed(2)),
    sunElevDeg: Number(elevDeg.toFixed(1)),
    isNight: st.isNight,
    weather: st.weather,
    cam: camMode,
  };

  if (statsEl && !hideHud) {
    statsEl.textContent =
      `t=${st.hours.toFixed(2)}h | sunEl=${elevDeg.toFixed(1)}° | ${st.isNight ? 'NIGHT' : 'DAY'}\n` +
      `wx=${st.weather.label} (${st.weather.code}, cloud=${Math.round(st.weather.cloud * 100)}%)\n` +
      `calls=${renderer.info.render.calls} | tris=${renderer.info.render.triangles}`;
  }

  frameCount++;
  if (frameCount >= 3) {
    window.__shotReady = true;
  }
}

let lastNow = performance.now();
function loop(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
  lastNow = now;
  tick(dt);
  if (!frozenShot || frameCount < 5) {
    requestAnimationFrame(loop);
  }
}
requestAnimationFrame(loop);
