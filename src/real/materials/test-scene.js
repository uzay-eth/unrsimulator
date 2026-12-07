// Standalone UNR Realistic Material Showcase & Test Scene (lane T1).
// Renders walls, roofs, plaza, asphalt road, sidewalk, lawn, bark, and architectural glass
// under the game's actual daylight & night atmosphere (`src/atmosphere/index.js`).
//
// URL params:
//   ?quality=high|medium|low  (default: high)
//   ?view=close3m|mid15m|far40m|night15m|roofs|road15m  (default: mid15m)
//   ?time=0..24  (default: 14.0 daylight; night15m defaults to 21.5)
//   ?hud=0       (hides HUD for clean stills)

import * as THREE from 'three';
import { createAtmosphere } from '../../atmosphere/index.js';
import { NIGHT, HOUR } from '../../world/night.js';
import { createMaterialRegistry } from '../core/materials.js';
import { createLoader } from '../core/loader.js';
import { createMaterialsController } from './index.js';

const params = new URLSearchParams(window.location.search);
const quality = ['high', 'medium', 'low'].includes(params.get('quality')) ? params.get('quality') : 'high';
const initialView = params.get('view') || 'mid15m';
const hideHud = params.get('hud') === '0';

// Fixed architectural viewpoints matching brief (3 m, 15 m, 40 m, night, roofs)
export const VIEWS = {
  close3m: {
    label: '3 m Close (Brick + Sandstone + Walnut Door + Glass + Pavers)',
    pos: [-8.2, 1.85, 5.1],
    look: [-12.0, 2.25, 2.3],
    time: 10.2,
  },
  mid15m: {
    label: '15 m Plaza & Facades (Brick Plaza + Historic & Modern)',
    pos: [2.6, 2.35, 16.0],
    look: [-6.8, 4.1, -3.5],
    time: 10.6,
  },
  far40m: {
    label: '40 m Vista (Asphalt + Granite Wall + Plaza + Lawn)',
    pos: [12.4, 3.0, 34.0],
    look: [6.0, 3.8, -14.0],
    time: 15.4,
  },
  road15m: {
    label: '15 m Road & Granite Wall (Sproul Comparison)',
    pos: [12.2, 2.45, 13.5],
    look: [16.5, 3.5, -10.0],
    time: 15.6,
  },
  night15m: {
    label: '15 m Night (Lit Windows + Lamp Glow)',
    pos: [2.6, 2.35, 16.0],
    look: [-6.8, 4.1, -3.5],
    time: 21.5,
  },
  roofs: {
    label: '15 m Roofs & Full Swatch Gallery',
    pos: [-1.0, 12.2, 16.5],
    look: [-2.0, 4.2, -14.0],
    time: 10.8,
  },
};

const renderer = new THREE.WebGLRenderer({
  antialias: quality === 'high',
  powerPreference: 'high-performance',
  preserveDrawingBuffer: true,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality === 'high' ? 2 : quality === 'medium' ? 1.5 : 1.25));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.2, 1200);
const events = new EventTarget();

let currentHour = params.has('time') ? Number(params.get('time')) : (VIEWS[initialView]?.time ?? 14.0);

const ctx = {
  THREE,
  scene,
  renderer,
  camera,
  quality,
  events,
  weatherLive: false,
  heightAt: () => 0,
  renoHours: () => currentHour,
  // June 15 afternoon gives crisp Sierra Nevada sunlight (~55 deg elevation at 14:00)
  renoNow: () => new Date(Date.UTC(2026, 5, 15, Math.floor(currentHour) + 7, Math.round((currentHour % 1) * 60))),
  getPlayer: () => ({ x: 0, y: 0, z: 0 }),
};

ctx.real = {
  materials: createMaterialRegistry(THREE),
  loader: createLoader(ctx, () => {}),
};

const materialsCtrl = createMaterialsController(ctx, {
  baseUrl: `${window.location.origin}/`,
});
const M = (id) => ctx.real.materials.get(id);

// Game's actual daylight & night sky atmosphere
const atmosphere = createAtmosphere(ctx);
atmosphere.setWeatherOverride?.({ code: 1, cloudCover: 28 }); // Crisp clear Reno sky with scattered high clouds

// Bake sky dome into PMREM environment map so PBR glass, metals, and specular reflections match the sky
const pmrem = new THREE.PMREMGenerator(renderer);
let envTarget = null;
function refreshEnvironment() {
  const skyScene = new THREE.Scene();
  // Match sky gradient + warm Sierra sun + ground bounce inside PMREM cube
  const state = atmosphere.getState();
  const night = state.nightFactor || 0;
  const zenith = new THREE.Color(night > 0.5 ? 0x09162e : 0x2663b8);
  const horizon = new THREE.Color(night > 0.5 ? 0x1b2b47 : 0x9ec0e6);
  const ground = new THREE.Color(night > 0.5 ? 0x121720 : 0x6b6054);
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(50, 24, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        uZenith: { value: zenith },
        uHorizon: { value: horizon },
        uGround: { value: ground },
        uSunDir: { value: state.sunDir.clone().normalize() },
        uNight: { value: night },
      },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `
        varying vec3 vDir;
        uniform vec3 uZenith, uHorizon, uGround, uSunDir;
        uniform float uNight;
        void main() {
          vec3 d = normalize(vDir);
          vec3 col = d.y >= 0.0
            ? mix(uHorizon, uZenith, pow(clamp(d.y, 0.0, 1.0), 0.55))
            : mix(uHorizon * 0.72, uGround, clamp(-d.y * 2.5, 0.0, 1.0));
          float sunDot = max(dot(d, uSunDir), 0.0);
          col += vec3(1.0, 0.94, 0.82) * pow(sunDot, 48.0) * (1.0 - uNight) * 2.5;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    })
  );
  skyScene.add(dome);
  const nextEnv = pmrem.fromScene(skyScene, 0.02);
  scene.environment = nextEnv.texture;
  if (envTarget) envTarget.dispose();
  envTarget = nextEnv;
  dome.geometry.dispose();
  dome.material.dispose();
}

// ---------- Geometry Helpers (exact 1 UV unit = 1 meter on every face) ----------

function makeBox(w, h, d, mat, { cast = true, receive = true } = {}) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const nx = Math.abs(norm.getX(i)), ny = Math.abs(norm.getY(i));
    if (ny > 0.5) uv.setXY(i, x + w * 0.5, z + d * 0.5);
    else if (nx > 0.5) uv.setXY(i, z + d * 0.5, y + h * 0.5);
    else uv.setXY(i, x + w * 0.5, y + h * 0.5);
  }
  uv.needsUpdate = true;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  return mesh;
}

function makePlane(w, d, mat, { receive = true } = {}) {
  const geo = new THREE.PlaneGeometry(w, d);
  geo.rotateX(-Math.PI / 2);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * w, uv.getY(i) * d);
  }
  uv.needsUpdate = true;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = receive;
  return mesh;
}

function makeCylinder(rt, rb, h, segs, mat) {
  const geo = new THREE.CylinderGeometry(rt, rb, h, segs, 1);
  const circ = Math.PI * (rt + rb);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * circ, uv.getY(i) * h);
  }
  uv.needsUpdate = true;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function addAt(parent, mesh, x, y, z) {
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

// ---------- Build the UNR Architectural Material Courtyard ----------

const world = new THREE.Group();
scene.add(world);

// 1. Wide campus ground base (lawn + dry grass edges)
addAt(world, makePlane(180, 180, M('lawn')), 0, -0.04, 0);
addAt(world, makePlane(55, 110, M('dry_grass')), -42, -0.02, -5);
addAt(world, makePlane(50, 110, M('dry_grass')), 48, -0.02, -5);

// 2. Central UNR Brick Paver Plaza (comparable to Knowledge Center Plaza & Sproul Plaza target stills)
addAt(world, makePlane(20, 48, M('brick_pavers')), -2, 0.0, 2);
// Crisp pale broom-finished concrete expansion bands crossing the brick plaza (just like target stills & Quad)
for (const zBand of [-16, -8, 0, 8, 16, 24]) {
  addAt(world, makeBox(20.1, 0.03, 0.55, M('sidewalk_concrete'), { cast: false }), -2, 0.005, zBand);
}
for (const xBand of [-8, 0, 6]) {
  addAt(world, makeBox(0.55, 0.03, 48.1, M('sidewalk_concrete'), { cast: false }), xBand, 0.005, 2);
}

// 3. Campus Asphalt Road (running north-south at x = 8..16.5, comparable to can-screenshot-sproul-horse)
addAt(world, makePlane(8.6, 110, M('asphalt')), 12.4, -0.01, -4);
// Raised cast concrete curbs flanking the asphalt road
addAt(world, makeBox(0.28, 0.16, 110, M('concrete')), 8.0, 0.06, -4);
addAt(world, makeBox(0.28, 0.16, 110, M('concrete')), 16.8, 0.06, -4);
// Wide broom-finished sidewalk beside the road & granite wall
addAt(world, makePlane(4.2, 110, M('sidewalk_concrete')), 19.0, 0.04, -4);
// Decomposed granite dirt path & landscape gravel border + riprap edge on west lawn
addAt(world, makePlane(3.2, 30, M('dirt')), -18.5, 0.0, 18);
addAt(world, makeBox(1.8, 0.06, 44, M('gravel'), { cast: false }), 7.0, 0.01, 2);
for (let i = 0; i < 6; i++) {
  const b = makeBox(1.1 + (i % 2) * 0.4, 0.55 + (i % 3) * 0.15, 0.9, M('stone_riprap'));
  b.rotation.y = i * 0.45;
  addAt(world, b, 6.7, 0.22, -16 + i * 1.4);
}
// Turf strip along far south-east lawn edge
addAt(world, makePlane(12, 22, M('turf_field')), 30, -0.01, 22);

// 4. LEFT HERO BUILDING — UNR Historic Brick + Sandstone Academic Hall (along x = -12)
// Mirrors Morrill Hall / Mackay School of Mines / Frandsen materials with real architectural reveals!
const leftWall = new THREE.Group();
world.add(leftWall);

// Granite ashlar plinth & sandstone water-table cap (split cleanly around the portico doorway z=2.0..4.4)
addAt(leftWall, makeBox(10, 1.15, 38, M('granite')), -17.0, 0.575, -2);
addAt(leftWall, makeBox(10.22, 0.24, 23.1, M('sandstone')), -17.0, 1.25, -9.45);
addAt(leftWall, makeBox(10.22, 0.24, 12.7, M('sandstone')), -17.0, 1.25, 10.65);

// North half: Historic mottled brick (z = -21..0); South half: Collegiate red brick (z = 0..17)
addAt(leftWall, makeBox(9.8, 7.6, 20.5, M('brick_historic')), -17.0, 5.15, -10.75);
addAt(leftWall, makeBox(9.8, 7.6, 17.5, M('brick_red')), -17.0, 5.15, 8.25);

// Sandstone horizontal belt course & projecting painted wood / sandstone cornice
addAt(leftWall, makeBox(10.16, 0.26, 38.2, M('sandstone')), -17.0, 5.05, -2);
addAt(leftWall, makeBox(10.45, 0.36, 38.5, M('sandstone')), -17.0, 9.0, -2);
addAt(leftWall, makeBox(10.7, 0.24, 38.8, M('wood_painted')), -17.0, 9.28, -2);

// Classical sandstone entrance portico at z = 3.2 (right in the 3 m close-up & 15 m hero view!)
addAt(leftWall, makeBox(2.4, 0.38, 5.6, M('granite')), -11.4, 0.19, 3.2);
addAt(leftWall, makeBox(2.0, 0.18, 5.0, M('granite')), -11.5, 0.47, 3.2);
for (const cz of [1.0, 2.35, 4.05, 5.4]) {
  addAt(leftWall, makeBox(0.62, 0.28, 0.62, M('sandstone')), -10.6, 0.70, cz);
  addAt(leftWall, makeCylinder(0.22, 0.26, 4.1, 18, M('sandstone')), -10.6, 2.85, cz);
  addAt(leftWall, makeBox(0.64, 0.24, 0.64, M('sandstone')), -10.6, 4.95, cz);
}
addAt(leftWall, makeBox(2.2, 0.58, 5.6, M('sandstone')), -11.3, 5.36, 3.2);
addAt(leftWall, makeBox(2.35, 0.18, 5.8, M('wood_painted')), -11.3, 5.74, 3.2);
// Recessed varnished walnut double entry door with carved sandstone jamb surround, glazed transom & bronze hardware
addAt(leftWall, makeBox(0.32, 3.5, 0.24, M('sandstone')), -12.02, 2.30, 2.15); // left jamb
addAt(leftWall, makeBox(0.32, 3.5, 0.24, M('sandstone')), -12.02, 2.30, 4.25); // right jamb
addAt(leftWall, makeBox(0.36, 0.28, 2.42, M('sandstone')), -12.00, 4.14, 3.20); // header lintel
const doorLeaf = makeBox(0.18, 2.72, 1.86, M('wood_door'));
// Rotate wood door UVs 90 deg so hardwood stiles/grain run vertically like historic UNR entry doors
{
  const uv = doorLeaf.geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i));
  uv.needsUpdate = true;
}
addAt(leftWall, doorLeaf, -12.04, 1.92, 3.20); // double walnut leaf
addAt(leftWall, makeBox(0.24, 2.72, 0.08, M('metal_dark')), -12.00, 1.92, 3.20); // center astragal
addAt(leftWall, makeBox(0.24, 0.10, 1.88, M('metal_dark')), -12.00, 0.62, 3.20); // bottom kick rail
addAt(leftWall, makeBox(0.26, 0.36, 0.05, M('bronze_patina')), -11.95, 1.55, 3.06); // left pull
addAt(leftWall, makeBox(0.26, 0.36, 0.05, M('bronze_patina')), -11.95, 1.55, 3.34); // right pull
addAt(leftWall, makeBox(0.22, 0.10, 1.88, M('metal_dark')), -12.01, 3.32, 3.20); // transom bar
addAt(leftWall, makeBox(0.08, 0.62, 1.84, M('glass_lit'), { cast: false }), -12.06, 3.68, 3.20); // glazed transom

// Real recessed punched windows (2 storeys along facade) with sandstone sills/lintels, dark mullions & sky-reflecting night-lit glass
function addPunchedWindow(parent, xFace, yCenter, zCenter, w, h, glassMat = M('glass')) {
  // Sandstone projecting sill & lintel
  addAt(parent, makeBox(0.34, 0.16, w + 0.32, M('sandstone')), xFace + 0.08, yCenter - h / 2 - 0.08, zCenter);
  addAt(parent, makeBox(0.28, 0.22, w + 0.36, M('sandstone')), xFace + 0.06, yCenter + h / 2 + 0.11, zCenter);
  // Dark bronze perimeter frame (creates 18 cm shadow reveal!)
  addAt(parent, makeBox(0.22, h, 0.10, M('metal_dark')), xFace + 0.02, yCenter, zCenter - w / 2 + 0.05);
  addAt(parent, makeBox(0.22, h, 0.10, M('metal_dark')), xFace + 0.02, yCenter, zCenter + w / 2 - 0.05);
  addAt(parent, makeBox(0.22, 0.10, w, M('metal_dark')), xFace + 0.02, yCenter + h / 2 - 0.05, zCenter);
  addAt(parent, makeBox(0.22, 0.10, w, M('metal_dark')), xFace + 0.02, yCenter - h / 2 + 0.05, zCenter);
  // Transom & center mullion
  addAt(parent, makeBox(0.16, 0.06, w - 0.1, M('metal_dark')), xFace + 0.02, yCenter + 0.15, zCenter);
  addAt(parent, makeBox(0.16, h - 0.1, 0.06, M('metal_dark')), xFace + 0.02, yCenter, zCenter);
  // Glass pane recessed inside frame
  addAt(parent, makeBox(0.06, h - 0.12, w - 0.12, glassMat, { cast: false }), xFace - 0.04, yCenter, zCenter);
}

for (const wz of [-17.5, -13.8, -10.1, -6.4, -2.7, 8.0, 11.7, 15.0]) {
  addPunchedWindow(leftWall, -12.08, 3.15, wz, 1.65, 2.45, wz > 6 ? M('glass_lit') : M('glass'));
  addPunchedWindow(leftWall, -12.08, 7.05, wz, 1.65, 2.35, M('glass'));
}
// Upper window above portico
addPunchedWindow(leftWall, -12.08, 7.15, 3.2, 2.1, 2.2, M('glass_lit'));

// Pitched roof bays showcasing shingle, copper patina, slate, clay tile, standing-seam metal
function addPitchedRoofBay(parent, xCenter, yBase, zCenter, depthX, lenZ, height, mat) {
  const halfX = depthX / 2;
  const slopeLen = Math.hypot(halfX, height);
  const angle = Math.atan2(height, halfX);
  for (const side of [-1, 1]) {
    const slab = makeBox(slopeLen + 0.35, 0.16, lenZ, mat);
    slab.rotation.z = side * angle;
    addAt(parent, slab, xCenter - side * (halfX * 0.5), yBase + height * 0.5, zCenter);
  }
  // Ridge cap
  addAt(parent, makeBox(0.32, 0.22, lenZ + 0.1, M('metal_dark')), xCenter, yBase + height + 0.05, zCenter);
}

addPitchedRoofBay(leftWall, -17.0, 9.36, -15.5, 10.6, 10.2, 3.2, M('slate'));
addPitchedRoofBay(leftWall, -17.0, 9.36, -5.0, 10.6, 10.2, 3.2, M('copper_patina'));
addPitchedRoofBay(leftWall, -17.0, 9.36, 5.5, 10.6, 10.2, 3.2, M('roof_shingle'));
addPitchedRoofBay(leftWall, -17.0, 9.36, 14.0, 10.6, 6.2, 3.2, M('clay_tile'));
// Brick & sandstone fire-wall parapets separating adjoining campus roof wings (no pasted strip look)
for (const pz of [-10.25, 0.25, 10.75]) {
  const parapetShape = new THREE.Shape();
  parapetShape.moveTo(-5.3, 0);
  parapetShape.lineTo(5.3, 0);
  parapetShape.lineTo(0, 3.55);
  parapetShape.closePath();
  const pGeo = new THREE.ExtrudeGeometry(parapetShape, { depth: 0.42, bevelEnabled: false });
  pGeo.translate(0, 0, -0.21);
  const pMesh = new THREE.Mesh(pGeo, M('brick_historic'));
  pMesh.castShadow = true;
  pMesh.receiveShadow = true;
  addAt(leftWall, pMesh, -17.0, 9.34, pz);
  addAt(leftWall, makeBox(0.56, 0.22, 0.56, M('sandstone')), -17.0, 12.92, pz);
}

// 5. RIGHT HERO WALL — 54 m Cut Granite Ashlar Facade beside Sidewalk & Asphalt Road
// Directly comparable to Sproul Hall in can-screenshot-sproul-horse.png at 3 m, 15 m, and 40 m!
const rightWall = new THREE.Group();
world.add(rightWall);

addAt(rightWall, makeBox(11, 10.5, 52, M('granite')), 26.8, 5.25, -4);
addAt(rightWall, makeBox(11.4, 0.5, 52.4, M('granite')), 26.8, 10.65, -4);
addAt(rightWall, makeBox(11.7, 0.32, 52.7, M('sandstone')), 26.8, 11.05, -4);
// Flat commercial roof membrane + parapet on top
addAt(rightWall, makePlane(10.6, 51.4, M('roof_membrane')), 26.8, 11.24, -4);
// Recessed tall neoclassical windows along the granite wall
for (let wz = -24; wz <= 18; wz += 4.2) {
  addPunchedWindow(rightWall, 21.32, 3.1, wz, 1.55, 3.2, M('glass'));
  addPunchedWindow(rightWall, 21.32, 7.6, wz, 1.55, 2.7, M('glass_curtain'));
}
// Projecting granite pilasters between bays for crisp architectural sunlight/shadow
for (let pz = -26.1; pz <= 20.5; pz += 8.4) {
  addAt(rightWall, makeBox(0.35, 10.4, 0.85, M('granite')), 21.18, 5.2, pz);
}

// 6. BACK MODERN UNR WING (z = -24, comparable to Joe Crowley Student Union & Knowledge Center)
// Combines collegiate red brick, anodized silver metal panel, precast & board-formed concrete, curtain glass!
const modernWing = new THREE.Group();
world.add(modernWing);

// Center glazed curtain-wall atrium
addAt(modernWing, makeBox(11.5, 10.2, 8.5, M('concrete_precast')), -1.5, 5.1, -28.0);
addAt(modernWing, makeBox(9.6, 8.6, 0.14, M('glass_curtain'), { cast: false }), -1.5, 4.9, -23.66);
// Aluminum curtain-wall mullions
for (let mx = -6.3; mx <= 3.31; mx += 1.6) {
  addAt(modernWing, makeBox(0.11, 8.8, 0.24, M('metal_dark')), mx, 4.9, -23.62);
}
for (const my of [0.6, 3.4, 6.2, 9.2]) {
  addAt(modernWing, makeBox(9.8, 0.14, 0.26, M('metal_dark')), -1.5, my, -23.62);
}
// Anodized silver metal panel cantilever & sunshade canopy (Crowley signature!)
addAt(modernWing, makeBox(12.2, 1.15, 2.0, M('metal_panel')), -1.5, 9.95, -23.2);
addAt(modernWing, makeBox(10.8, 0.28, 2.6, M('metal_panel')), -1.5, 3.55, -22.5);
// Flanking architectural wings: left = brick_buff + metal_panel; right = board_concrete + brick_red
addAt(modernWing, makeBox(6.4, 9.2, 8.0, M('brick_buff')), -9.6, 4.6, -27.2);
addAt(modernWing, makeBox(6.8, 0.35, 8.4, M('metal_panel')), -9.6, 9.35, -27.2);
addAt(modernWing, makeBox(6.6, 9.4, 8.0, M('board_concrete')), 6.8, 4.7, -27.2);
addAt(modernWing, makeBox(6.8, 0.4, 8.4, M('sandstone')), 6.8, 9.55, -27.2);
// Standing-seam metal roof crowning the modern wing + solid precast gable infill (no hollow gap)
addPitchedRoofBay(modernWing, -1.5, 10.5, -28.0, 9.2, 12.2, 2.2, M('roof_standing_seam'));
const gableShape = new THREE.Shape();
gableShape.moveTo(-4.5, 0);
gableShape.lineTo(4.5, 0);
gableShape.lineTo(0, 2.15);
gableShape.closePath();
const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: 8.4, bevelEnabled: false });
const gUv = gableGeo.attributes.uv;
for (let i = 0; i < gUv.count; i++) gUv.setXY(i, gUv.getX(i), gUv.getY(i));
gableGeo.translate(0, 0, -4.2);
const gableMesh = new THREE.Mesh(gableGeo, M('concrete_precast'));
gableMesh.castShadow = true;
gableMesh.receiveShadow = true;
addAt(modernWing, gableMesh, -1.5, 10.45, -28.0);

// 7. ARCHITECTURAL SWATCH TERRACE (clean low garden bays along east plaza edge x=4.6..6.2
// so the modern curtain-wall atrium shines completely unobstructed while showcasing stucco,
// lap_siding, cmu_block, and corrugated_metal!)
const swatchWall = new THREE.Group();
world.add(swatchWall);
const extraSwatches = [
  ['stucco', -16.2],
  ['lap_siding', -12.4],
  ['cmu_block', -8.6],
  ['corrugated_metal', -4.8],
];
for (const [id, sz] of extraSwatches) {
  addAt(swatchWall, makeBox(0.65, 2.4, 3.2, M(id)), 5.6, 1.2, sz);
  addAt(swatchWall, makeBox(0.80, 0.14, 3.35, M('sandstone')), 5.6, 2.47, sz);
}

// 8. Architectural Specimen Bark Bollards & Tall Timber Columns (bark, bark_conifer, bark_pale)
// Grounded inside granite & gravel tree wells — no spiky bare branch silhouettes in the sky.
const barkColumns = [
  { x: -6.8, z: 10.8, r: 0.34, h: 9.2, mat: 'bark' },
  { x: 4.4, z: 7.4, r: 0.28, h: 8.8, mat: 'bark_pale' },
  { x: 4.4, z: 0.8, r: 0.31, h: 9.0, mat: 'bark_conifer' },
  { x: -7.0, z: -10.5, r: 0.35, h: 9.4, mat: 'bark' },
];
for (const t of barkColumns) {
  addAt(world, makeBox(1.85, 0.14, 1.85, M('granite')), t.x, 0.07, t.z);
  addAt(world, makeBox(1.55, 0.15, 1.55, M('gravel'), { cast: false }), t.x, 0.08, t.z);
  addAt(world, makeCylinder(t.r * 0.82, t.r * 1.12, t.h, 16, M(t.mat)), t.x, t.h / 2, t.z);
}

// 9. Distant Campus Termination & Sierra Nevada Foothills Backdrop (closes the north end of the road
// so the asphalt avenue terminates into campus architecture + mountains instead of a flat void horizon)
const backdrop = new THREE.Group();
world.add(backdrop);
// Campus perimeter brick & sandstone entrance wall across north end of road (z = -56)
addAt(backdrop, makeBox(46, 2.4, 0.8, M('brick_historic')), 16, 1.2, -56);
addAt(backdrop, makeBox(46.4, 0.24, 1.0, M('sandstone')), 16, 2.52, -56);
for (const gx of [6.5, 18.5, 29.5]) {
  addAt(backdrop, makeBox(1.4, 3.6, 1.4, M('brick_red')), gx, 1.8, -56);
  addAt(backdrop, makeBox(1.65, 0.3, 1.65, M('sandstone')), gx, 3.72, -56);
}
// Distant north campus academic hall rising beyond the perimeter wall
addAt(backdrop, makeBox(38, 14.5, 14, M('brick_red')), 14, 7.25, -72);
addAt(backdrop, makeBox(38.5, 0.55, 14.5, M('sandstone')), 14, 14.7, -72);
addAt(backdrop, makeBox(14, 11.0, 0.2, M('glass_curtain'), { cast: false }), 14, 7.5, -64.9);
addAt(backdrop, makeBox(26, 11.5, 12, M('concrete_precast')), -20, 5.75, -76);
addAt(backdrop, makeBox(24, 10.5, 12, M('brick_buff')), 46, 5.25, -70);
// Distant Sierra foothills ridge silhouette along the horizon
const ridgeMat = new THREE.MeshStandardMaterial({ color: 0x6f7c8a, roughness: 0.96, metalness: 0.0 });
for (const [rx, rz, rw, rh] of [[-120, -240, 220, 38], [30, -260, 260, 52], [190, -230, 220, 40]]) {
  const m = new THREE.Mesh(new THREE.ConeGeometry(rw * 0.5, rh, 6), ridgeMat);
  m.position.set(rx, rh * 0.42, rz);
  m.scale.set(1.3, 1.0, 0.4);
  backdrop.add(m);
}

// Campus Memorial Bronze Obelisk & Sandstone Pedestal (granite steps + dressed sandstone + aged bronze obelisk)
addAt(world, makeBox(2.2, 0.22, 2.2, M('granite')), -3.8, 0.11, 2.5);
addAt(world, makeBox(1.65, 0.22, 1.65, M('granite')), -3.8, 0.33, 2.5);
addAt(world, makeBox(1.18, 1.32, 1.18, M('sandstone')), -3.8, 1.10, 2.5);
addAt(world, makeBox(1.32, 0.16, 1.32, M('sandstone')), -3.8, 1.84, 2.5);
// Cast bronze memorial plaque inset on sandstone pedestal face
addAt(world, makeBox(0.76, 0.52, 0.04, M('bronze_patina')), -3.8, 1.18, 3.10);
// Stepped cast bronze tapered obelisk & pyramidion cap
addAt(world, makeBox(0.74, 0.22, 0.74, M('bronze_patina')), -3.8, 2.03, 2.5);
const obelisk = makeCylinder(0.14, 0.30, 1.85, 4, M('bronze_patina'));
obelisk.rotation.y = Math.PI / 4;
addAt(world, obelisk, -3.8, 3.06, 2.5);
const pyramidion = makeCylinder(0.005, 0.14, 0.28, 4, M('bronze_patina'));
pyramidion.rotation.y = Math.PI / 4;
addAt(world, pyramidion, -3.8, 4.12, 2.5);

// Campus wood-and-iron benches
for (const bz of [4.0, 11.2]) {
  addAt(world, makeBox(0.55, 0.08, 2.1, M('wood')), 4.4, 0.46, bz);
  addAt(world, makeBox(0.08, 0.45, 2.1, M('wood')), 4.66, 0.72, bz);
  addAt(world, makeBox(0.50, 0.45, 0.08, M('metal_dark')), 4.4, 0.225, bz - 0.85);
  addAt(world, makeBox(0.50, 0.45, 0.08, M('metal_dark')), 4.4, 0.225, bz + 0.85);
}

// Acorn lamp posts + real warm PointLights active at night
const lampLights = [];
for (const [lx, lz] of [[5.8, 12.0], [5.8, -4.0], [-9.2, 10.0], [-9.2, -6.0]]) {
  addAt(world, makeCylinder(0.06, 0.11, 3.6, 10, M('metal_dark')), lx, 1.8, lz);
  const globe = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 12, 10),
    new THREE.MeshStandardMaterial({ color: 0xfff5e4, emissive: 0xffb35c, emissiveIntensity: 0.2, roughness: 0.25 })
  );
  addAt(world, globe, lx, 3.72, lz);
  const pl = new THREE.PointLight(0xffb463, 0, 22, 1.6);
  pl.position.set(lx, 3.65, lz);
  scene.add(pl);
  lampLights.push({ pl, globe });
}

// ---------- Camera, Time & Render Control ----------

function applyView(viewId, explicitTime = null) {
  const v = VIEWS[viewId] || VIEWS.mid15m;
  camera.position.set(...v.pos);
  camera.lookAt(...v.look);
  camera.updateMatrixWorld();

  currentHour = explicitTime != null ? explicitTime : v.time;
  atmosphere.setTimeOverride?.(currentHour);
  atmosphere.update(0.016, new THREE.Vector3(...v.look));
  const state = atmosphere.getState();
  NIGHT.value = state.nightFactor;
  HOUR.value = currentHour;

  // Enable warm lamp glow at dusk/night
  const lampOn = Math.max(0, Math.min(1, (NIGHT.value - 0.12) / 0.43));
  for (const { pl, globe } of lampLights) {
    pl.intensity = lampOn * 14.0;
    globe.material.emissiveIntensity = 0.2 + lampOn * 4.5;
  }

  refreshEnvironment();
  renderer.render(scene, camera);
}

// Expose deterministic test/capture API on window
window.__t1Scene = {
  VIEWS,
  renderer,
  scene,
  camera,
  ctx,
  materialsCtrl,
  atmosphere,
  ready: false,
  applyView,
  async waitLoaded() {
    await ctx.real.loader.idle();
    renderer.render(scene, camera);
    return {
      tier: materialsCtrl.getTier(),
      loadedCount: [...materialsCtrl.materials.values()].filter((m) => m.userData.realMaterial?.loaded).length,
      totalCount: materialsCtrl.materials.size,
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
    };
  },
  setTier: async (tier) => {
    ctx.quality = tier;
    materialsCtrl.setTier(tier);
    await ctx.real.loader.idle();
    renderer.render(scene, camera);
  },
};

// Minimal HUD for interactive inspection (hidden when ?hud=0)
const hud = document.getElementById('hud');
if (hideHud) {
  hud.classList.add('hidden');
} else {
  const renderHud = (active) => {
    hud.innerHTML = `<b>UNR Real Materials (T1)</b> · tier: <code>${materialsCtrl.getTier()}</code> · hour: <code>${currentHour.toFixed(1)}</code><br/>`
      + Object.entries(VIEWS).map(([id, v]) => `<button data-v="${id}" class="${id === active ? 'active' : ''}">${id}</button>`).join('');
    for (const btn of hud.querySelectorAll('button')) {
      btn.onclick = () => { applyView(btn.dataset.v); renderHud(btn.dataset.v); };
    }
  };
  renderHud(initialView);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.render(scene, camera);
});

// Start loader (simulating Play), wait for all WebP PBR sets, and render initial view
applyView(initialView, params.has('time') ? Number(params.get('time')) : null);
ctx.real.loader.start();
ctx.real.loader.idle().then(() => {
  applyView(initialView, params.has('time') ? Number(params.get('time')) : null);
  window.__t1Scene.ready = true;
});
