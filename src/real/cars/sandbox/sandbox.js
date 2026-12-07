// Model sheet for the parked cars: every variant at every level, lit like a sunny afternoon, from ?view=front|rear|side|top.
// npx vite --host 127.0.0.1 then /src/real/cars/sandbox/index.html?view=front&lod=0
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { VARIANTS, carModel } from '../models.js';
import { createCarMaterial, geometryOf } from '../index.js';
import { paintFor } from '../placements.js';

const params = new URLSearchParams(location.search);
const view = params.get('view') || 'front';
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9cc0e4);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.7;
const sun = new THREE.DirectionalLight(0xfff1dd, 2.6);
sun.position.set(-12, 22, 10); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20 });
scene.add(sun);
scene.add(new THREE.HemisphereLight(0xbfd8ff, 0x8a7a66, 0.5));
const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x5b5957, roughness: 0.95 }));
ground.receiveShadow = true;
scene.add(ground);
const mat = createCarMaterial();
let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const lods = params.has('lod') ? [Number(params.get('lod'))] : [0, 1, 2];
lods.forEach((lod, row) => {
  VARIANTS.forEach((v, k) => {
    const m = carModel(v, lod);
    const mesh = new THREE.InstancedMesh(geometryOf(m), mat, 1);
    const s = lod === 2 ? carModel(v, 0) : null;
    const M = new THREE.Matrix4().compose(new THREE.Vector3((k - 1.5) * 3.2, 0, (row - (lods.length - 1) / 2) * 7), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2), lod === 2 ? new THREE.Vector3(s.length, s.height, s.width) : new THREE.Vector3(1, 1, 1));
    mesh.setMatrixAt(0, M);
    const c = paintFor(rnd); for (let i = 0; i < 3 * k; i++) paintFor(rnd);
    mesh.setColorAt(0, new THREE.Color(...(params.get('paint') === 'white' ? [0.85, 0.85, 0.85] : c)));
    mesh.castShadow = true; mesh.receiveShadow = true;
    scene.add(mesh);
  });
});
const cam = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 0.1, 200);
const D = lods.length > 1 ? 26 : 16;
const at = { front: [D * 0.45, D * 0.35, D * 0.8], rear: [-D * 0.45, D * 0.35, -D * 0.8], side: [D, D * 0.25, 0.01], top: [0.01, D * 1.3, 0.02] }[view];
cam.position.set(...at); cam.lookAt(0, 0.6, 0);
renderer.render(scene, cam);
window.__ready = true;
