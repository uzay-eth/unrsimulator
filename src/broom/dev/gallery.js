// Standalone dev gallery for inspecting the six Nevada broom woods, glow tiers, trails, and sparkles.
// Never part of the production build (vite.config.js builds index.html only).
// URL params:
//   ?view=woods                 six woods side by side (default level=0; optional &level=0..9&fly=1&angle=side)
//   ?view=levels&wood=<id>      +0, +4, +7, +9 of one wood side by side, flying at cruise speed
//   &time=day|dusk|night        lighting preset matching campus atmosphere (default day)
//   &t=<seconds>                freeze animation at a fixed time for repeatable stills
//   &orbit=1                    enable slow camera orbit (off by default)
import * as THREE from 'three';
import { WOODS, WOOD_IDS, glowTier } from '../../../shared/broom.js';
import { WOOD_LOOKS } from '../woods-look.js';
import { createBroomVisual } from '../../fly/broom.js';
import { createFlightVFX } from '../../fly/vfx.js';
import { updateCharLight } from '../../atmosphere/charLight.js';

const params = new URLSearchParams(location.search);
const view = params.get('view') === 'levels' ? 'levels' : 'woods';
const woodParam = WOOD_IDS.includes(params.get('wood')) ? params.get('wood') : 'pine';
const timePreset = ['day', 'dusk', 'night'].includes(params.get('time')) ? params.get('time') : 'day';
const angleMode = params.get('angle') === 'side' ? 'side' : 'threequarter';
const levelParam = Math.max(0, Math.min(9, Number.parseInt(params.get('level') ?? '0', 10) || 0));
const forceFly = params.get('fly') === '1' || view === 'levels' || levelParam >= 7;
const orbitOn = params.get('orbit') === '1';
const frozenT = params.has('t') ? Math.max(0, Number(params.get('t')) || 0) : null;

const TIME_PRESETS = {
  day: {
    label: 'Day',
    sky: 0x6cb0eb,
    fog: 0x9ac8ef,
    ground: 0x6f9852,
    hemiSky: 0xbfe0ff,
    hemiGround: 0x9e8b70,
    hemiInt: 1.0,
    sunColor: 0xfff6e5,
    sunInt: 2.65,
    sunPos: [14, 22, 16],
    exposure: 1.02,
    nightFactor: 0.0,
  },
  dusk: {
    label: 'Dusk',
    sky: 0x3b3f7a,
    fog: 0x6f5580,
    ground: 0x5c4f54,
    hemiSky: 0x9b94d4,
    hemiGround: 0x70544e,
    hemiInt: 1.12,
    sunColor: 0xff985e,
    sunInt: 1.28,
    sunPos: [-16, 8, 16],
    exposure: 1.12,
    nightFactor: 0.52,
  },
  night: {
    label: 'Night',
    sky: 0x0b1630,
    fog: 0x132240,
    ground: 0x162030,
    hemiSky: 0x5a7aac,
    hemiGround: 0x40372e,
    hemiInt: 0.66,
    sunColor: 0xb8cef2,
    sunInt: 1.0,
    sunPos: [10, 18, 12],
    exposure: 1.22,
    nightFactor: 1.0,
  },
};

const lighting = TIME_PRESETS[timePreset];
const stage = document.getElementById('stage');
const hudTitle = document.getElementById('hud-title');
const hudMeta = document.getElementById('hud-meta');
const labelsEl = document.getElementById('labels');

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = lighting.exposure;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(lighting.sky);
scene.fog = new THREE.FogExp2(lighting.fog, 0.012);

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 250);

// Hemisphere + directional sun/moon light matching the game's atmosphere setup
const hemi = new THREE.HemisphereLight(lighting.hemiSky, lighting.hemiGround, lighting.hemiInt);
scene.add(hemi);

const sun = new THREE.DirectionalLight(lighting.sunColor, lighting.sunInt);
sun.position.set(...lighting.sunPos);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 2;
sun.shadow.camera.far = 65;
sun.shadow.camera.left = -16;
sun.shadow.camera.right = 16;
sun.shadow.camera.top = 12;
sun.shadow.camera.bottom = -12;
sun.shadow.bias = -0.0005;
scene.add(sun);

const moonDir = new THREE.Vector3(...lighting.sunPos).normalize();
updateCharLight(lighting.nightFactor, moonDir);

// Matte ground plane
const groundGeo = new THREE.PlaneGeometry(140, 140);
const groundMat = new THREE.MeshStandardMaterial({ color: lighting.ground, roughness: 0.94, metalness: 0.0 });
const ground = new THREE.Mesh(groundGeo, groundMat);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

// Flight VFX system (trails & sparkles for flying tier 2+ brooms)
const vfx = createFlightVFX({
  scene,
  camera,
  nightFactor: () => lighting.nightFactor,
});

// Build the displayed broom lineup
const items = [];
const remoteFlyers = [];
let camBasePos = new THREE.Vector3(0, 3.8, 10.0);
let camTarget = new THREE.Vector3(0, 0.95, -0.4);

function addBroomSlot({ id, title, sub, skin, x, y, z, heading, flying, labelOffsetY = 1.65 }) {
  const holder = new THREE.Group();
  holder.position.set(x, y, z);
  // Matches engine convention: avatar.rotation.y = heading - Math.PI / 2
  holder.rotation.y = heading - Math.PI / 2;
  const visual = createBroomVisual(null, skin);
  holder.add(visual.group);
  scene.add(holder);

  const label = document.createElement('div');
  label.className = 'broom-label';
  label.innerHTML = `<div class="title">${title}</div><div class="sub">${sub}</div>`;
  labelsEl.appendChild(label);

  items.push({ id, title, sub, skin, holder, visual, x, y, z, heading, flying, label, labelOffsetY });
}

if (view === 'woods') {
  const isSide = angleMode === 'side';
  hudTitle.textContent = levelParam > 0
    ? `Six Nevada Woods at +${levelParam} (${lighting.label})`
    : `Six Nevada Woods at +0 (${lighting.label})`;

  if (isSide) {
    // 2 rows x 3 columns pure side profile (prow pointing right +X, bristles on left -X)
    const cols = [-4.7, 0, 4.7];
    const rows = [2.35, 0.40];
    WOODS.forEach((w, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      addBroomSlot({
        id: idx + 1,
        title: w.name,
        sub: levelParam > 0 ? `+${levelParam} · tier ${glowTier(levelParam)}` : '+0',
        skin: { wood: w.id, level: levelParam },
        x: cols[col],
        y: rows[row],
        z: 0,
        heading: 0, // prow +X, tail -X
        flying: forceFly,
        labelOffsetY: 1.50,
      });
    });
    camBasePos.set(0.15, 2.30, 11.8);
    camTarget.set(0.15, 2.00, 0);
  } else {
    // 2 rows x 3 columns crisp 3/4 showcase grid: all 6 brooms fully in frame, equal scale, zero overlap
    const colGap = forceFly ? 5.6 : 4.85;
    const cols = [-colGap, 0, colGap];
    const rows = forceFly ? [2.85, 0.65] : [2.45, 0.45];
    const rowZs = forceFly ? [-0.7, 0.2] : [-0.3, 0.2];
    const heading = forceFly ? -0.16 : -0.22; // gentle 3/4 angle showing prow depth + full shaft & bristle profile
    WOODS.forEach((w, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      addBroomSlot({
        id: idx + 1,
        title: w.name,
        sub: levelParam > 0 ? `+${levelParam} · tier ${glowTier(levelParam)}` : '+0',
        skin: { wood: w.id, level: levelParam },
        x: cols[col] + (forceFly ? 0.25 : -0.10),
        y: rows[row],
        z: rowZs[row],
        heading,
        flying: forceFly,
        labelOffsetY: 1.54,
      });
    });
    camBasePos.set(0.0, forceFly ? 3.35 : 2.95, forceFly ? 15.2 : 13.4);
    camTarget.set(0.0, forceFly ? 2.35 : 2.05, 0.0);
  }
} else {
  // ?view=levels&wood=<id>: +0, +4, +7, +9 side by side in a spacious 2x2 comparison grid flying at cruise speed
  const woodMeta = WOODS.find((w) => w.id === woodParam) || WOODS[0];
  const levels = [
    { lv: 0, note: 'Tier 0 · None', col: -3.25, row: 2.60, z: -0.3 },
    { lv: 4, note: 'Tier 1 · Faint glow', col: 3.25, row: 2.60, z: -0.3 },
    { lv: 7, note: 'Tier 2 · Glow + trail', col: -3.25, row: 0.60, z: 0.2 },
    { lv: 9, note: 'Tier 3 · Bright + sparkles', col: 3.25, row: 0.60, z: 0.2 },
  ];
  hudTitle.textContent = `${woodMeta.name} — Glow Tiers (${lighting.label})`;
  const heading = -0.18;
  levels.forEach((entry, idx) => {
    addBroomSlot({
      id: idx + 1,
      title: `+${entry.lv}`,
      sub: entry.note,
      skin: { wood: woodParam, level: entry.lv },
      x: entry.col + 0.22,
      y: entry.row,
      z: entry.z,
      heading,
      flying: true,
      labelOffsetY: 1.56,
    });
  });
  camBasePos.set(0.0, 2.95, 11.7);
  camTarget.set(0.0, 2.25, 0.0);
}

camera.position.copy(camBasePos);
camera.lookAt(camTarget);
camera.updateMatrixWorld(true);

const _proj = new THREE.Vector3();
function positionLabels() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  for (const item of items) {
    _proj.set(item.x + 0.15, item.y + item.labelOffsetY, item.z + 0.35);
    _proj.project(camera);
    const sx = (_proj.x * 0.5 + 0.5) * w;
    const sy = (-_proj.y * 0.5 + 0.5) * h;
    item.label.style.left = `${sx.toFixed(1)}px`;
    item.label.style.top = `${sy.toFixed(1)}px`;
  }
}

let simTime = 0;
function stepSimulation(dt) {
  simTime += dt;
  remoteFlyers.length = 0;
  for (const item of items) {
    item.visual.update(dt, {
      speed: item.flying ? 11.2 : 0,
      vy: 0,
      bank: 0,
      grounded: !item.flying,
      dashing: false,
      glowTime: simTime,
    });
    if (item.flying) {
      remoteFlyers.push({
        id: item.id,
        x: item.x,
        y: item.y,
        z: item.z,
        heading: item.heading,
        speed: 11.2,
        vy: 0,
        pitch: 0,
        grounded: false,
        dashing: false,
        skin: item.skin,
      });
    }
  }
  vfx.update(dt, null, false, remoteFlyers, null);
}

function renderAndPublish() {
  if (orbitOn && frozenT === null) {
    const ang = simTime * 0.22;
    const rad = Math.hypot(camBasePos.x - camTarget.x, camBasePos.z - camTarget.z);
    camera.position.set(camTarget.x + Math.sin(ang) * rad, camBasePos.y, camTarget.z + Math.cos(ang) * rad);
    camera.lookAt(camTarget);
    camera.updateMatrixWorld(true);
  }
  renderer.render(scene, camera);
  positionLabels();

  const calls = renderer.info.render.calls;
  const triangles = renderer.info.render.triangles;
  const vfxCounts = vfx.counts;
  const info = {
    view,
    wood: view === 'levels' ? woodParam : 'all',
    level: view === 'woods' ? levelParam : '0,4,7,9',
    time: timePreset,
    flying: forceFly,
    simTime: +simTime.toFixed(3),
    brooms: items.length,
    calls,
    broomAndVfxCalls: Math.max(0, calls - 1), // minus the 1 ground plane
    triangles,
    vfxCounts,
  };
  window.__galleryInfo = info;
  hudMeta.textContent = `Draw calls: ${calls} (brooms+vfx: ${info.broomAndVfxCalls}) · Tris: ${triangles.toLocaleString()} · Trails: ${vfxCounts.trails} · Sparkles: ${vfxCounts.sparkles}`;
  return info;
}

// Fast-forward deterministically when &t=<seconds> is supplied so trails & shimmer are populated and repeatable
const warmupSeconds = frozenT !== null ? frozenT : (forceFly ? 1.6 : 0);
const fixedStep = 1 / 60;
const steps = Math.max(1, Math.round(warmupSeconds / fixedStep));
if (warmupSeconds > 0) {
  for (let i = 0; i < steps; i++) stepSimulation(fixedStep);
} else {
  stepSimulation(0);
}

const firstInfo = renderAndPublish();
console.log('[gallery]', JSON.stringify(firstInfo));
window.__galleryReady = true;

if (frozenT === null) {
  let prev = performance.now();
  const loop = (now) => {
    const dt = Math.min(0.05, Math.max(0, (now - prev) * 0.001));
    prev = now;
    stepSimulation(dt);
    renderAndPublish();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderAndPublish();
});

// Expose wood catalogue summary for interactive console inspection
window.__woodLooks = WOOD_LOOKS;
