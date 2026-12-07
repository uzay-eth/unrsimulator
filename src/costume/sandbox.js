// Interactive showcase & headless screenshot sandbox for Adventurer classes & Hunt art (owner: Neon C / Neon H).
// URL params:
//   ?cls=warden|pathfinder|sage|mender  &colorway=0..5  &mode=walk|run  &emote=wave|...
//   &banner=0..12|-1  &saddle=-1|0|1|2  &trim=0|1  &time=14|22  &kind=leaf|...|set:quad
//   &hairStyle=short|long|bun|curly|ponytail|none  &angle=front|back|34|34back|side|follow
//   &speed=<m/s>  &turnRate=<rad/s>  &braking=0|1  &t=<sec>  &clean=1
//   ?view=showcase|classes-front|classes-back|classes-follow|colorways|emotes|perf
//        |find|finds|setpiece|sparkle|new-colorways|gold-trim

import * as THREE from 'three';
import { ALL_COLORWAYS, BANNERS, CLASSES, CLASS_IDS, EMOTES, NO_BANNER } from '../../shared/protocol.js';
import { KIND_IDS, SET_IDS } from '../../shared/hunt.js';
import { PALETTE } from '../atmosphere/palette.js';
import { createAtmosphere } from '../atmosphere/index.js';
import { createAvatar, DEFAULT_LOOK } from '../avatar/index.js';
import { patchAvatarObjectMaterials } from '../avatar/nightMat.js';
import { createFindArt } from '../hunt/art.js';
import { createAdventurer, CLASS_PALETTES } from './index.js';

const params = new URLSearchParams(location.search);
const host = document.getElementById('canvas-host');
const hud = document.getElementById('hud');
const badge = document.getElementById('badge');

const isClean = params.get('clean') === '1';
if (isClean) {
  hud.style.display = 'none';
}

// --- Renderer & Sunlit Nevada Courtyard Scene (matches UNR Simulator tone mapping & palette) ---
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
host.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x88b4dc);
scene.fog = new THREE.Fog(0x9bc0e0, 28, 95);

const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.15, 2000);

// Use real UNR Simulator atmosphere whenever ?time= is passed (e.g. time=14 day, time=22 night)
const useAtmosphere = params.has('time');
const timeHour = useAtmosphere ? Number(params.get('time')) : 14;
let atmosphere = null;

if (!useAtmosphere) {
  // Warm afternoon Reno sun + sky/lawn hemisphere fill + subtle rim light for back-silhouette legibility
  const hemi = new THREE.HemisphereLight(0xdbeeff, 0x6c8056, 0.85);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xfff4df, 2.25);
  sun.position.set(11, 18, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 2;
  sun.shadow.camera.far = 55;
  const sd = 14;
  sun.shadow.camera.left = -sd;
  sun.shadow.camera.right = sd;
  sun.shadow.camera.top = sd;
  sun.shadow.camera.bottom = -sd;
  sun.shadow.bias = -0.0005;
  scene.add(sun);

  const rimLight = new THREE.DirectionalLight(0xc2dcff, 0.55);
  rimLight.position.set(-10, 8, -12);
  scene.add(rimLight);
}

// Ground: UNR Quad lawn + stone paver walkway + distant Sierra foothills strip
const groundGroup = new THREE.Group();
const lawnGeo = new THREE.PlaneGeometry(160, 160);
lawnGeo.rotateX(-Math.PI * 0.5);
const lawnMat = new THREE.MeshStandardMaterial({ color: PALETTE.grass, roughness: 0.92, metalness: 0 });
const lawn = new THREE.Mesh(lawnGeo, lawnMat);
lawn.receiveShadow = true;
groundGroup.add(lawn);

const pathGeo = new THREE.PlaneGeometry(24, 18);
pathGeo.rotateX(-Math.PI * 0.5);
const pathMat = new THREE.MeshStandardMaterial({ color: PALETTE.path, roughness: 0.88, metalness: 0 });
const path = new THREE.Mesh(pathGeo, pathMat);
path.position.y = 0.004;
path.receiveShadow = true;
groundGroup.add(path);

// Subtle low-poly brick colonnade & cypress backdrop so scale reads like UNR's Quad
const brickMat = new THREE.MeshStandardMaterial({ color: PALETTE.brick, roughness: 0.85 });
const trimMat = new THREE.MeshStandardMaterial({ color: PALETTE.trim, roughness: 0.85 });
const wallMesh = new THREE.Mesh(new THREE.BoxGeometry(26, 6.5, 1.5), brickMat);
wallMesh.position.set(0, 3.25, -14.5);
wallMesh.receiveShadow = true;
groundGroup.add(wallMesh);
const cornice = new THREE.Mesh(new THREE.BoxGeometry(26.6, 0.5, 1.9), trimMat);
cornice.position.set(0, 6.65, -14.5);
groundGroup.add(cornice);
for (let i = -3; i <= 3; i++) {
  const col = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.30, 5.8, 8), trimMat);
  col.position.set(i * 3.2, 2.9, -13.2);
  groundGroup.add(col);
}
scene.add(groundGroup);

const ctx = {
  THREE,
  scene,
  camera,
  renderer,
  palette: PALETTE,
  quality: 'high',
  weatherLive: false,
  renoHours: () => timeHour,
  renoNow: () => new Date('2026-10-15T12:00:00Z'),
  nightFactor: () => (atmosphere ? atmosphere.getState().nightFactor : 0),
  getAtmosphere: () => (atmosphere ? atmosphere.getState() : null),
};

if (useAtmosphere) {
  atmosphere = createAtmosphere(ctx);
  atmosphere.setTimeOverride(timeHour);
  atmosphere.setWeatherOverride({ code: 0 });
  atmosphere.update(0, new THREE.Vector3(0, 0, 0));
}

// Helper: count visible meshes & triangles inside an Object3D (respecting parent Group.visible!)
function measureObject(root) {
  let calls = 0;
  let triangles = 0;
  root.traverseVisible((obj) => {
    if (obj.isMesh && obj.geometry) {
      calls++;
      const g = obj.geometry;
      triangles += g.index ? g.index.count / 3 : (g.attributes.position?.count || 0) / 3;
    }
  });
  return { calls, triangles: Math.round(triangles) };
}

// Track active showcase entities & optional hunt find art so switching views disposes cleanly
let actors = [];
let findArt = null;
let sparkleDemoFn = null;
let cameraTarget = new THREE.Vector3(0, 1.0, 0);
let orbitYaw = 0;
let orbitPitch = 0.20;
let orbitDist = 5.5;
let animateLive = !params.has('t');
let fixedTime = params.has('t') ? Number(params.get('t')) : null;
let dragState = null;

function clearActors() {
  for (const a of actors) {
    scene.remove(a.object);
    a.dispose?.();
  }
  actors = [];
  if (findArt) {
    findArt.dispose();
    findArt = null;
  }
  sparkleDemoFn = null;
}

function addActor(inst, x, z, rotY, stateFn) {
  inst.object.position.set(x, 0, z);
  inst.object.rotation.y = rotY;
  patchAvatarObjectMaterials(inst.object);
  scene.add(inst.object);
  actors.push({ ...inst, stateFn });
  return inst;
}

const isPortrait = () => window.innerWidth < window.innerHeight;

const SKIN_SAMPLES = [0xf7d7bd, 0xebc29e, 0xd49c6e, 0xb67b4d, 0x8a5430];
const HAIR_SAMPLES = [0x1e1815, 0x452d1e, 0x993d24, 0xb8864b, 0xc8cdd4];
const HAIR_STYLES_SAMPLE = ['short', 'long', 'ponytail', 'curly', 'bun'];

function setCameraSpherical(tx, ty, tz, yaw, pitch, dist, fov = 46) {
  cameraTarget.set(tx, ty, tz);
  orbitYaw = yaw;
  orbitPitch = pitch;
  orbitDist = dist;
  camera.fov = fov;
  camera.updateProjectionMatrix();
  applyOrbitCamera();
}

function applyOrbitCamera() {
  const cp = Math.cos(orbitPitch);
  const sp = Math.sin(orbitPitch);
  camera.position.set(
    cameraTarget.x + Math.sin(orbitYaw) * cp * orbitDist,
    cameraTarget.y + sp * orbitDist,
    cameraTarget.z + Math.cos(orbitYaw) * cp * orbitDist,
  );
  camera.lookAt(cameraTarget);
}

// Compute exact draw call & triangle metrics for every class
function runBudgetAudit() {
  const report = {};
  for (const cls of CLASS_IDS) {
    const a = createAdventurer(ctx, { cls, colorway: 0, banner: 1, skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short' });
    a.update(0, { mode: 'walk', speed: 0, grounded: true, t: 0 });
    const walk = measureObject(a.object);
    report[cls] = { walk };
    a.dispose();
  }
  return report;
}

const budgetAudit = runBudgetAudit();

function buildView() {
  clearActors();

  const hasClsParam = params.has('cls') && !params.has('view');
  const view = params.get('view') || (hasClsParam ? 'single' : 'showcase');

  if (view === 'single') {
    const cls = CLASS_IDS.includes(params.get('cls')) ? params.get('cls') : 'warden';
    const colorway = Math.max(0, Math.min(ALL_COLORWAYS - 1, Number(params.get('colorway') || 0)));
    const mode = params.get('mode') || 'walk';
    const emote = params.get('emote') || null;
    const banner = params.has('banner') ? Number(params.get('banner')) : 1; // Business blue default so pennant reads clearly
    const saddle = params.has('saddle') ? Number(params.get('saddle')) : -1;
    const trim = params.get('trim') === '1' ? 1 : 0;
    const hairStyle = params.get('hairStyle') || 'short';
    const angle = params.get('angle') || 'front';
    const speed = params.has('speed')
      ? Number(params.get('speed'))
      : (mode === 'run' ? 6.5 : 0);
    const turnRate = Number(params.get('turnRate') || 0);
    const braking = params.get('braking') === '1';

    const look = { cls, colorway, banner, saddle, trim, skin: 0xd49c6e, hair: 0x2c1d15, hairStyle };
    const adv = createAdventurer(ctx, look);
    // Character faces -z when rotY=0.
    // For 'front', rotate PI so face looks toward +z (camera); for 'back'/'follow', rotY=0 so camera at +z sees back!
    let rotY = Math.PI;
    if (angle === 'back' || angle === 'follow') rotY = 0;
    else if (angle === '34') rotY = Math.PI * 0.78;
    else if (angle === '34back') rotY = Math.PI * 0.22;
    else if (angle === 'side') rotY = Math.PI * 0.5;

    addActor(adv, 0, 0, rotY, (t) => ({
      mode,
      speed,
      running: mode === 'run',
      grounded: true,
      vy: 0,
      emote,
      emoteT: emote ? (fixedTime != null ? fixedTime : (t % 3.0) + 0.5) : 0,
      turnRate,
      braking,
      t,
    }));

    const targetY = 1.02;
    if (angle === 'follow') {
      // Exact UNR Simulator follow camera distance (~6.2 m behind, fov 60, pitch 0.30)!
      setCameraSpherical(0, 1.35, 0, 0, 0.28, 6.2, 60);
    } else {
      setCameraSpherical(0, targetY, 0, 0, 0.12, 3.25, 44);
    }
    return;
  }

  if (view === 'classes-front' || view === 'classes-back' || view === 'classes-follow') {
    const rotY = view === 'classes-front' ? Math.PI : 0;
    const banners = [8, 0, 4, 2]; // Journalism crimson, Agriculture green, Liberal Arts purple, Education gold
    const hairStyles = ['short', 'short', 'long', 'ponytail'];
    const cw = Math.max(0, Math.min(ALL_COLORWAYS - 1, Number(params.get('colorway') || 0)));
    const trim = params.get('trim') === '1' ? 1 : 0;
    CLASS_IDS.forEach((cls, i) => {
      const x = (i - 1.5) * 1.45;
      const adv = createAdventurer(ctx, {
        cls,
        colorway: cw,
        banner: params.has('banner') ? Number(params.get('banner')) : banners[i],
        trim,
        skin: SKIN_SAMPLES[i % SKIN_SAMPLES.length],
        hair: HAIR_SAMPLES[i % HAIR_SAMPLES.length],
        hairStyle: hairStyles[i],
      });
      addActor(adv, x, 0, rotY, (t) => ({
        mode: 'walk',
        speed: Number(params.get('speed') || 0),
        grounded: true,
        t,
      }));
    });
    if (view === 'classes-follow') {
      // Exact 6.5m follow-camera distance behind all 4 classes (fov 60)
      setCameraSpherical(0, 1.25, 0, 0, 0.28, 6.5, 60);
    } else {
      setCameraSpherical(0, 1.05, 0, 0, 0.14, 5.4, 44);
    }
    return;
  }

  if (view === 'colorways') {
    const cls = CLASS_IDS.includes(params.get('cls')) ? params.get('cls') : 'warden';
    const angle = params.get('angle') || 'front';
    const rotY = angle === 'back' ? 0 : Math.PI;
    const banner = params.has('banner') ? Number(params.get('banner')) : 1;
    const trim = params.get('trim') === '1' ? 1 : 0;
    for (let cw = 0; cw < ALL_COLORWAYS; cw++) {
      const x = (cw - (ALL_COLORWAYS - 1) * 0.5) * 1.32;
      const adv = createAdventurer(ctx, {
        cls,
        colorway: cw,
        banner,
        trim,
        skin: SKIN_SAMPLES[cw % SKIN_SAMPLES.length],
        hair: HAIR_SAMPLES[cw % HAIR_SAMPLES.length],
        hairStyle: HAIR_STYLES_SAMPLE[cw % HAIR_STYLES_SAMPLE.length],
      });
      addActor(adv, x, 0, rotY, (t) => ({ mode: 'walk', speed: 0, grounded: true, t }));
    }
    setCameraSpherical(0, 1.05, 0, 0, 0.14, isPortrait() ? 9.6 : 6.8, 46);
    return;
  }

  // --- HUNT ART VIEWS (owner: Neon H) ---
  if (view === 'find') {
    const kind = params.get('kind') || 'leaf';
    findArt = createFindArt(ctx);
    // Stand on lawn edge (x=0, z=10 puts it right on green grass or x=0, z=0 on stone path; put at z=9.2 lawn border!)
    const posZ = params.get('surface') === 'path' ? 0 : 9.4;
    findArt.set([{ k: `demo:${kind}`, kind, x: 0, y: 0, z: posZ }]);
    const nf = atmosphere ? atmosphere.getState().nightFactor : 0;
    findArt.update(0.6, camera, nf);
    const portrait = isPortrait();
    // Show object crisply + full ground glow ring + slender night light beacon!
    setCameraSpherical(0, 0.68, posZ, 0.25, 0.26, portrait ? 2.85 : 2.15, portrait ? 52 : 44);
    return;
  }

  if (view === 'finds') {
    findArt = createFindArt(ctx);
    const portrait = isPortrait();
    const list = [];
    // Place on the sunny lawn/path border so both grass and stone contrast show!
    const zBase = 8.4;
    if (portrait) {
      // Tidy 2-column x 4-row grid for 390x844 phone view + tidy 2+3 set keepsake cluster so nothing crops!
      KIND_IDS.forEach((id, i) => {
        const col = i % 2;
        const row = Math.floor(i / 2);
        list.push({ k: `all:${id}`, kind: id, x: (col - 0.5) * 1.15, y: 0, z: zBase + (row - 1.8) * 1.12 });
      });
      if (params.get('withSets') === '1') {
        const setCoords = [[-0.56, 2.05], [0.56, 2.05], [-0.90, 3.05], [0, 3.05], [0.90, 3.05]];
        SET_IDS.forEach((sid, i) => {
          list.push({ k: `set:${sid}`, kind: `set:${sid}`, x: setCoords[i][0], y: 0, z: zBase + setCoords[i][1] });
        });
      }
      findArt.set(list);
      findArt.update(0.7, camera, atmosphere ? atmosphere.getState().nightFactor : 0);
      setCameraSpherical(0, 0.52, zBase + 0.55, 0, 0.46, 7.6, 52);
    } else {
      // Crisp 2-row x 4-col landscape showcase (front: 4 common, back: 4 rare)
      KIND_IDS.forEach((id, i) => {
        const col = i % 4;
        const row = Math.floor(i / 4);
        list.push({ k: `all:${id}`, kind: id, x: (col - 1.5) * 1.12, y: 0, z: zBase + (row === 0 ? 0.65 : -0.75) });
      });
      if (params.get('withSets') === '1') {
        SET_IDS.forEach((sid, i) => {
          list.push({ k: `set:${sid}`, kind: `set:${sid}`, x: (i - 2) * 0.95, y: 0, z: zBase - 2.05 });
        });
      }
      findArt.set(list);
      findArt.update(0.7, camera, atmosphere ? atmosphere.getState().nightFactor : 0);
      setCameraSpherical(0, 0.62, zBase - 0.1, 0, 0.34, params.get('withSets') === '1' ? 5.6 : 4.45, 44);
    }
    return;
  }

  if (view === 'setpiece') {
    findArt = createFindArt(ctx);
    const portrait = isPortrait();
    const zBase = 9.0;
    const list = [];
    if (params.get('single') === '1') {
      const sid = params.get('set') || 'quad';
      list.push({ k: `set:${sid}`, kind: `set:${sid}`, x: 0, y: 0, z: zBase });
      findArt.set(list);
      findArt.update(0.6, camera, atmosphere ? atmosphere.getState().nightFactor : 0);
      setCameraSpherical(0, 0.68, zBase, 0.22, 0.26, portrait ? 2.85 : 2.15, portrait ? 52 : 44);
    } else {
      // All 5 tinted set keepsakes cleanly framed inside both 1440x900 and 390x844
      if (portrait) {
        const coords = [[-0.56, -0.75], [0.56, -0.75], [-0.78, 0.55], [0, 1.35], [0.78, 0.55]];
        SET_IDS.forEach((sid, i) => {
          list.push({ k: `set:${sid}`, kind: `set:${sid}`, x: coords[i][0], y: 0, z: zBase + coords[i][1] });
        });
        findArt.set(list);
        findArt.update(0.6, camera, atmosphere ? atmosphere.getState().nightFactor : 0);
        setCameraSpherical(0, 0.60, zBase + 0.25, 0, 0.38, 6.2, 52);
      } else {
        SET_IDS.forEach((sid, i) => {
          list.push({ k: `set:${sid}`, kind: `set:${sid}`, x: (i - 2) * 0.92, y: 0, z: zBase });
        });
        findArt.set(list);
        findArt.update(0.6, camera, atmosphere ? atmosphere.getState().nightFactor : 0);
        setCameraSpherical(0, 0.68, zBase, 0, 0.28, 4.35, 44);
      }
    }
    return;
  }

  if (view === 'sparkle') {
    findArt = createFindArt(ctx);
    const portrait = isPortrait();
    const zBase = 9.2;
    const kind = params.get('kind') || 'compass';
    // Show a campus student beside a just-picked find spot with a lively sparkle burst + a nearby unpicked find!
    const adv = createAvatar(ctx, { ...DEFAULT_LOOK, style: 'adventurer', cls: 'pathfinder', colorway: 4, banner: 5, trim: 1 });
    addActor(adv, -0.78, zBase + 0.12, Math.PI * 0.68, (t) => ({ mode: 'walk', speed: 0, emote: 'cheer', emoteT: 0.72, grounded: true, t }));
    findArt.set([{ k: 'nearby', kind: 'set:lake', x: 1.05, y: 0, z: zBase - 0.55 }]);
    const nf = atmosphere ? atmosphere.getState().nightFactor : 0;
    const burstAge = params.has('burstAge') ? Number(params.get('burstAge')) : 0.20;
    findArt.pickFx(0.10, 0, zBase + 0.08, kind);
    findArt.pickFx(0.18, 0.08, zBase + 0.12, 'set:quad');
    // Step cleanly to peak sparkle bloom
    const steps = Math.max(1, Math.round(burstAge / 0.02));
    for (let s = 0; s < steps; s++) findArt.update(burstAge / steps, camera, nf);
    sparkleDemoFn = (t) => {
      if (Math.floor((t - 0.02) / 1.1) !== Math.floor(t / 1.1)) {
        findArt.pickFx(0.10, 0, zBase + 0.08, kind);
      }
    };
    setCameraSpherical(0.02, 0.88, zBase, 0.14, 0.22, portrait ? 4.8 : 3.55, portrait ? 52 : 45);
    return;
  }

  if (view === 'new-colorways') {
    const cw = Math.max(0, Math.min(ALL_COLORWAYS - 1, Number(params.get('colorway') ?? 4)));
    const angle = params.get('angle') || '34';
    const rotY = angle === 'back' ? 0 : (angle === '34back' ? Math.PI * 0.22 : (angle === 'front' ? Math.PI : Math.PI * 0.86));
    const trim = params.get('trim') === '1' ? 1 : 0;
    const banner = params.has('banner') ? Number(params.get('banner')) : NO_BANNER;
    const portrait = isPortrait();
    const hairStyles = ['short', 'short', 'long', 'ponytail'];
    if (portrait) {
      // Crisp 2x2 staggered quartet with clear sightlines between front & back rows on 390x844!
      const pos = [[-0.70, -1.05], [0.70, -1.05], [-0.74, 1.25], [0.74, 1.25]];
      CLASS_IDS.forEach((cls, i) => {
        const av = createAvatar(ctx, {
          ...DEFAULT_LOOK,
          style: 'adventurer',
          cls,
          colorway: cw,
          banner,
          trim,
          skin: SKIN_SAMPLES[i % SKIN_SAMPLES.length],
          hair: HAIR_SAMPLES[i % HAIR_SAMPLES.length],
          hairStyle: hairStyles[i],
        });
        addActor(av, pos[i][0], pos[i][1], rotY, (t) => ({ mode: 'walk', speed: 0, grounded: true, t }));
      });
      setCameraSpherical(0, 1.02, 0.15, 0, 0.34, 7.2, 52);
    } else {
      CLASS_IDS.forEach((cls, i) => {
        const x = (i - 1.5) * 1.42;
        const av = createAvatar(ctx, {
          ...DEFAULT_LOOK,
          style: 'adventurer',
          cls,
          colorway: cw,
          banner,
          trim,
          skin: SKIN_SAMPLES[i % SKIN_SAMPLES.length],
          hair: HAIR_SAMPLES[i % HAIR_SAMPLES.length],
          hairStyle: hairStyles[i],
        });
        addActor(av, x, 0, rotY, (t) => ({ mode: 'walk', speed: 0, grounded: true, t }));
      });
      setCameraSpherical(0, 1.06, 0, 0, 0.14, 5.3, 44);
    }
    return;
  }

  if (view === 'gold-trim') {
    const portrait = isPortrait();
    // Plain vs gold trim comparison (Warden left plain vs Warden, Pathfinder, Sage, Mender with gleaming gold banner trim!)
    const setups = portrait
      ? [
          { cls: 'warden', cw: 0, banner: 1, trim: 0, x: -0.78, z: -1.10, rotY: Math.PI * 0.10 },
          { cls: 'warden', cw: 0, banner: 1, trim: 1, x: 0.78, z: -1.10, rotY: Math.PI * 0.10 },
          { cls: 'pathfinder', cw: 4, banner: 8, trim: 1, x: -0.92, z: 1.05, rotY: Math.PI * 0.14 },
          { cls: 'mender', cw: 5, banner: 4, trim: 1, x: 0.0, z: 1.35, rotY: Math.PI * 0.06 },
          { cls: 'sage', cw: 0, banner: 5, trim: 1, x: 0.92, z: 1.05, rotY: -Math.PI * 0.62 },
        ]
      : [
          { cls: 'warden', cw: 0, banner: 1, trim: 0, x: -2.95, z: 0.15, rotY: Math.PI * 0.12 },
          { cls: 'warden', cw: 0, banner: 1, trim: 1, x: -1.45, z: 0.05, rotY: Math.PI * 0.12 },
          { cls: 'pathfinder', cw: 4, banner: 8, trim: 1, x: -0.10, z: -0.05, rotY: Math.PI * 0.10 },
          { cls: 'sage', cw: 0, banner: 5, trim: 1, x: 1.25, z: -0.05, rotY: -Math.PI * 0.62 },
          { cls: 'mender', cw: 5, banner: 4, trim: 1, x: 2.55, z: 0.15, rotY: Math.PI * 0.08 },
        ];
    for (const s of setups) {
      const av = createAvatar(ctx, {
        ...DEFAULT_LOOK,
        style: 'adventurer',
        cls: s.cls,
        colorway: s.cw,
        banner: s.banner,
        trim: s.trim,
        hairStyle: 'short',
      });
      addActor(av, s.x, s.z, s.rotY, (t) => ({ mode: 'walk', speed: 0, grounded: true, t }));
    }
    setCameraSpherical(0, 1.15, 0.1, 0, portrait ? 0.30 : 0.16, portrait ? 7.9 : 5.7, portrait ? 52 : 44);
    return;
  }

  if (view === 'emotes') {
    EMOTES.forEach((em, i) => {
      const cls = CLASS_IDS[i % CLASS_IDS.length];
      const cw = Math.floor(i / CLASS_IDS.length) % ALL_COLORWAYS;
      const x = (i - 3.5) * 1.18;
      const adv = createAdventurer(ctx, {
        cls,
        colorway: cw,
        banner: i % BANNERS.length,
        skin: SKIN_SAMPLES[i % SKIN_SAMPLES.length],
        hair: HAIR_SAMPLES[i % HAIR_SAMPLES.length],
        hairStyle: HAIR_STYLES_SAMPLE[i % HAIR_STYLES_SAMPLE.length],
      });
      addActor(adv, x, 0, Math.PI, (t) => ({
        mode: 'walk',
        speed: 0,
        grounded: true,
        emote: em,
        emoteT: fixedTime != null ? fixedTime : 0.85,
        t,
      }));
    });
    setCameraSpherical(0, 1.0, 0, 0, 0.14, 8.8, 45);
    return;
  }

  if (view === 'perf') {
    // 24 simultaneous adventurers (walking and running) sharing geometries & materials!
    for (let i = 0; i < 24; i++) {
      const row = Math.floor(i / 6);
      const col = i % 6;
      const x = (col - 2.5) * 2.1;
      const z = (row - 1.5) * 2.6;
      const cls = CLASS_IDS[i % CLASS_IDS.length];
      const cw = Math.floor(i / 4) % ALL_COLORWAYS;
      const mode = i < 8 ? 'run' : 'walk';
      const adv = createAdventurer(ctx, {
        cls,
        colorway: cw,
        banner: i % 4 === 0 ? NO_BANNER : (i % BANNERS.length),
        skin: SKIN_SAMPLES[i % SKIN_SAMPLES.length],
        hair: HAIR_SAMPLES[i % HAIR_SAMPLES.length],
        hairStyle: HAIR_STYLES_SAMPLE[i % HAIR_STYLES_SAMPLE.length],
      });
      addActor(adv, x, z, Math.PI * 0.85, (t) => ({
        mode,
        speed: mode === 'run' ? 6.5 : 3.4,
        grounded: true,
        t: t + i * 0.25,
      }));
    }
    setCameraSpherical(0, 1.4, 0.4, 0.22, 0.34, 15.5, 48);
    return;
  }

  // Default 'showcase': ALL 4 classes x 4 colourways (16 characters)!
  // 4 tiered rows by class (front-to-back or left-to-right columns by class so each class reads cleanly!)
  for (let cIdx = 0; cIdx < CLASS_IDS.length; cIdx++) {
    const cls = CLASS_IDS[cIdx];
    for (let cw = 0; cw < ALL_COLORWAYS; cw++) {
      const x = -4.6 + cIdx * 2.4 + (cw % 2) * 0.92;
      const z = -2.2 + Math.floor(cw / 2) * 2.0 + (cw % 2) * 0.35;
      const bannerIdx = cw === 3 ? NO_BANNER : (cIdx * 3 + cw) % BANNERS.length;
      const adv = createAdventurer(ctx, {
        cls,
        colorway: cw,
        banner: bannerIdx,
        skin: SKIN_SAMPLES[(cIdx + cw) % SKIN_SAMPLES.length],
        hair: HAIR_SAMPLES[(cIdx * 2 + cw) % HAIR_SAMPLES.length],
        hairStyle: HAIR_STYLES_SAMPLE[(cIdx + cw) % HAIR_STYLES_SAMPLE.length],
      });
      // Slight alternating angle so both front details & back silhouettes gleam!
      const rotY = cw === 1 ? Math.PI * 0.22 : Math.PI * 0.92;
      addActor(adv, x, z, rotY, (t) => ({
        mode: 'walk',
        speed: 0,
        grounded: true,
        t: t + cIdx * 0.4 + cw * 0.2,
      }));
    }
  }

  setCameraSpherical(0.6, 1.25, 0.2, 0.06, 0.28, 12.6, 46);
}

// --- Interactive HUD Controls ---
function buildHUD() {
  const mkSel = (label, key, opts, cur) => {
    const wrap = document.createElement('label');
    wrap.textContent = label;
    const sel = document.createElement('select');
    for (const [val, text] of opts) {
      const o = document.createElement('option');
      o.value = String(val);
      o.textContent = text;
      if (String(val) === String(cur)) o.selected = true;
      sel.appendChild(o);
    }
    sel.onchange = () => {
      const p = new URLSearchParams(location.search);
      if (key === 'view') {
        p.delete('cls');
        p.set('view', sel.value);
      } else {
        p.delete('view');
        p.set(key, sel.value);
      }
      location.search = p.toString();
    };
    wrap.appendChild(sel);
    return wrap;
  };

  const curView = params.get('view') || (params.has('cls') ? 'single' : 'showcase');
  hud.appendChild(mkSel('View', 'view', [
    ['showcase', '4×4 Lineup'],
    ['classes-front', '4 Classes (Front)'],
    ['classes-back', '4 Classes (Back)'],
    ['classes-follow', '4 Classes (6.5m Follow)'],
    ['emotes', 'All 8 Emotes'],
    ['perf', '24 Remote Stress'],
  ], curView));

  hud.appendChild(mkSel('Class', 'cls', CLASSES.map((c) => [c.id, c.name]), params.get('cls') || 'warden'));
  hud.appendChild(mkSel('Colorway', 'colorway', Array.from({ length: ALL_COLORWAYS }, (_, i) => [i, `${i}: ${CLASS_PALETTES[params.get('cls') || 'warden']?.[i]?.name || i}`]), params.get('colorway') || '0'));
  hud.appendChild(mkSel('Mode', 'mode', [['walk', 'Walk'], ['run', 'Run']], params.get('mode') || 'walk'));
  hud.appendChild(mkSel('Emote', 'emote', [['', 'None'], ...EMOTES.map((e) => [e, e])], params.get('emote') || ''));
  hud.appendChild(mkSel('Angle', 'angle', [['front', 'Front'], ['back', 'Back'], ['follow', '6m Follow'], ['34', '3/4 Front'], ['side', 'Side']], params.get('angle') || 'front'));
  hud.appendChild(mkSel('Banner', 'banner', [[NO_BANNER, 'None'], ...BANNERS.map((b, i) => [i, b.short])], params.get('banner') ?? '1'));
  hud.appendChild(mkSel('Trim', 'trim', [[0, 'Standard'], [1, 'Gold Trim']], params.get('trim') ?? '0'));
}

buildHUD();
buildView();

// Mouse orbit & wheel zoom for manual inspection
renderer.domElement.addEventListener('pointerdown', (e) => {
  dragState = { x: e.clientX, y: e.clientY, yaw: orbitYaw, pitch: orbitPitch };
});
window.addEventListener('pointermove', (e) => {
  if (!dragState) return;
  orbitYaw = dragState.yaw - (e.clientX - dragState.x) * 0.008;
  orbitPitch = Math.max(-0.1, Math.min(1.25, dragState.pitch + (e.clientY - dragState.y) * 0.006));
  applyOrbitCamera();
});
window.addEventListener('pointerup', () => { dragState = null; });
renderer.domElement.addEventListener('wheel', (e) => {
  orbitDist = Math.max(1.8, Math.min(24, orbitDist * (e.deltaY > 0 ? 1.1 : 0.91)));
  applyOrbitCamera();
}, { passive: true });
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- Animation & Snapshot Ready Loop ---
let simTime = fixedTime != null ? fixedTime : 0;
let lastNow = performance.now();
let frames = 0;

function updateStats() {
  const info = renderer.info.render;
  const mem = renderer.info.memory;
  window.__stats = {
    calls: info.calls,
    triangles: info.triangles,
    geometries: mem.geometries,
    textures: mem.textures,
    actors: actors.length,
    findDrawCalls: findArt ? findArt.drawCalls : 0,
    nightFactor: atmosphere ? atmosphere.getState().nightFactor : 0,
    budgetAudit,
  };
  if (!isClean) {
    const wa = budgetAudit.warden.walk;
    const pa = budgetAudit.pathfinder.walk;
    const sa = budgetAudit.sage.walk;
    const ma = budgetAudit.mender.walk;
    badge.textContent =
      `Scene: ${info.calls} calls | ${info.triangles} tris | ${mem.geometries} geos  —  ` +
      `Warden ${wa.calls}dc/${wa.triangles}t  Pathfinder ${pa.calls}dc/${pa.triangles}t  ` +
      `Sage ${sa.calls}dc/${sa.triangles}t  Mender ${ma.calls}dc/${ma.triangles}t`;
  } else {
    badge.style.display = 'none';
  }
}

function tick() {
  requestAnimationFrame(tick);
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastNow) / 1000);
  lastNow = now;

  if (animateLive) {
    simTime += dt;
  }

  for (const a of actors) {
    const st = a.stateFn(simTime);
    a.update(animateLive ? dt : 0, st);
  }
  if (atmosphere) {
    atmosphere.update(animateLive ? dt : 0, cameraTarget);
  }
  if (findArt) {
    if (animateLive && sparkleDemoFn) sparkleDemoFn(simTime);
    findArt.update(animateLive ? dt : 0, camera, atmosphere ? atmosphere.getState().nightFactor : 0);
  }

  renderer.render(scene, camera);
  updateStats();
  frames++;

  if (frames === 3 && !window.__shotReady) {
    window.__shotReady = true;
  }
}

// Perform immediate initial pose + render so first frame is clean
for (const a of actors) a.update(0, a.stateFn(simTime));
if (atmosphere) atmosphere.update(0, cameraTarget);
if (findArt) findArt.update(0, camera, atmosphere ? atmosphere.getState().nightFactor : 0);
renderer.render(scene, camera);
updateStats();
tick();
