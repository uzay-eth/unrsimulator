// T3b test scene (dev only, not in the build): one landmark on the real terrain with a daylight sky, sun shadows and
// a sky environment for reflections. ?id=knowledge-center&view=hero|near|far|<x,y,z,tx,ty,tz>&shot=1
import * as THREE from 'three';
import { createT3bLandmarks } from './landmarks.js';

const q = new URLSearchParams(location.search);
const id = q.get('id') || 'knowledge-center';

const VIEWS = {
  'knowledge-center': {
    hero: [-62, 34, -18, 20, 30, -55], near: [-14, 22.5, -44, 10, 27, -55], far: [-105, 48, -2, 25, 30, -60], street: [-30, 22, -35, 30, 30, -60],
    tower: [0, 22.5, -12, 22, 30, -25], south: [60, 27, 5, 60, 32, -35],
  },
  'fleischmann-planetarium': { hero: [-293, 39.5, -284, -284, 44, -322], near: [-289, 38.6, -300, -285, 43, -316], far: [-250, 50, -270, -284, 42, -330], north: [-275, 42, -372, -281, 44, -335] },
  'mackay-stadium': { hero: [-115.6, 50, -482.7, -134.2, 42, -419], near: [-115.3, 36.5, -455.6, -136.4, 40, -423.6], far: [-85.6, 95, -580, -120, 38, -442], seats: [-100, 45, -470, -150, 40, -415] },
  'lawlor-events-center': { hero: [-150, 36, -130, -190, 42, -237], near: [-170, 34, -170, -186, 38, -186], far: [-90, 70, -100, -190, 40, -237] },
  'pennington-sac': { hero: [95, 24, 380, 30, 30, 362], far: [110, 60, 420, 25, 28, 355] },
  'wiegand-fitness': { hero: [-70, 26, 10, -110, 32, -40], far: [-40, 60, 30, -120, 30, -65] },
  'church-fine-arts': { hero: [-108, 25.5, 215, -60, 28, 185], far: [-150, 60, 120, -55, 28, 190] },
  'davidson-math-science': { hero: [380, 16, 450, 300, 22, 452], west: [220, 16, 440, 300, 22, 452], far: [380, 60, 380, 295, 20, 452] },
  'student-union': { hero: [0, 30, -88, 18, 36, -150], near: [6, 27, -126, 22, 31, -143], far: [-30, 45, -60, 10, 35, -170], sw: [-55, 30, -125, -10, 35, -175] },
};

async function main() {
  const world = await (await fetch('/data/world.json')).json();
  const tbuf = new Uint16Array(await (await fetch('/data/terrain.bin')).arrayBuffer());
  const T = world.meta.terrain;
  const heightAt = (x, z) => {
    const fx = (x - T.x0) / T.cell, fz = (z - T.z0) / T.cell;
    const ix = Math.max(0, Math.min(T.nx - 2, Math.floor(fx))), iz = Math.max(0, Math.min(T.nz - 2, Math.floor(fz)));
    const tx = Math.min(1, Math.max(0, fx - ix)), tz = Math.min(1, Math.max(0, fz - iz));
    const s = (i, j) => { const v = tbuf[j * T.nx + i]; return v === 65535 ? 0 : T.base + v * T.scale; };
    return (s(ix, iz) * (1 - tx) + s(ix + 1, iz) * tx) * (1 - tz) + (s(ix, iz + 1) * (1 - tx) + s(ix + 1, iz + 1) * tx) * tz;
  };
  const byId = new Map(world.buildings.map((b) => [b.id, b]));
  const colliders = [];
  const ctx = {
    world, heightAt, building: (i) => byId.get(i) || null,
    findPlace: (t) => world.places.find((p) => p.name.toLowerCase().includes(String(t).toLowerCase())) || null,
    addCollider: (c) => colliders.push(c), palette: {}, materials: {}, quality: 'high', isMobile: false,
    nightFactor: () => 0,
  };

  const W = innerWidth, H = innerHeight;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(W, H); renderer.setPixelRatio(1);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();

  // sky: gradient dome + sun glow, also used (via PMREM) as the reflection environment
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { sun: { value: new THREE.Vector3(-0.45, 0.62, 0.55).normalize() } },
    vertexShader: 'varying vec3 vd; void main(){ vd = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); gl_Position.z = gl_Position.w; }',
    fragmentShader: `varying vec3 vd; uniform vec3 sun;
      void main(){ float h = max(vd.y, 0.0);
        vec3 zen = vec3(0.16,0.36,0.72), hor = vec3(0.70,0.80,0.92), gnd = vec3(0.42,0.40,0.37);
        vec3 c = mix(hor, zen, pow(h, 0.55));
        if (vd.y < 0.0) c = mix(hor*0.9, gnd, min(1.0, -vd.y*4.0));
        float s = max(dot(normalize(vd), sun), 0.0);
        c += vec3(1.0,0.9,0.7) * (pow(s, 600.0)*20.0 + pow(s, 8.0)*0.25);
        // a few soft cumulus bands
        float cl = smoothstep(0.55, 0.9, sin(vd.x*9.0+sin(vd.z*7.0)*1.5)*sin(vd.z*6.0+vd.x*3.0)*0.5+0.5) * smoothstep(0.05,0.25,vd.y) * (1.0-smoothstep(0.5,0.8,vd.y));
        c = mix(c, vec3(0.96,0.96,0.97), cl*0.85);
        gl_FragColor = vec4(c, 1.0); }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), skyMat);
  sky.scale.setScalar(3000); scene.add(sky);
  const envScene = new THREE.Scene(); const sky2 = sky.clone(); sky2.scale.setScalar(50); envScene.add(sky2);
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(envScene, 0.02).texture;

  const sunDir = skyMat.uniforms.sun.value;
  const sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
  scene.add(sun, sun.target);
  sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096);
  const sc = sun.shadow.camera; sc.left = -150; sc.right = 150; sc.top = 150; sc.bottom = -150; sc.near = 1; sc.far = 600;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
  scene.add(new THREE.HemisphereLight(0xcfe0f5, 0x6a5f50, 0.5));

  const L = createT3bLandmarks(null).find((l) => l.id === id);
  const t0 = performance.now();
  const obj = L.build(ctx);
  const ms = performance.now() - t0;
  scene.add(obj);
  const bb = new THREE.Box3().setFromObject(obj); const ctr = bb.getCenter(new THREE.Vector3());
  sun.position.copy(ctr).addScaledVector(sunDir, 300); sun.target.position.copy(ctr);

  // terrain patch with a lawn colour
  const R = 260, N = 130;
  const tg = new THREE.PlaneGeometry(R * 2, R * 2, N, N); tg.rotateX(-Math.PI / 2);
  const tp = tg.attributes.position;
  for (let i = 0; i < tp.count; i++) { const x = tp.getX(i) + ctr.x, z = tp.getZ(i) + ctr.z; tp.setXYZ(i, x, heightAt(x, z) - 0.05, z); }
  tg.computeVertexNormals();
  const terr = new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ color: 0x6f8f4a, roughness: 0.95 }));
  terr.receiveShadow = true; scene.add(terr);
  // nearby generic buildings as grey blocks for context
  const ctxMat = new THREE.MeshStandardMaterial({ color: 0xb8b0a4, roughness: 0.9 });
  for (const b of world.buildings) {
    if (L.replaces.includes(b.id) || !b.fp) continue;
    const c = b.fp[0]; if (Math.hypot(c[0] - ctr.x, c[1] - ctr.z) > R) continue;
    const sh = new THREE.Shape(b.fp.map(([x, z]) => new THREE.Vector2(x, -z)));
    const g = new THREE.ExtrudeGeometry(sh, { depth: Math.max(3, b.eave - b.base), bevelEnabled: false });
    g.rotateX(-Math.PI / 2); g.translate(0, b.base, 0);
    const m = new THREE.Mesh(g, ctxMat); m.castShadow = m.receiveShadow = true; scene.add(m);
  }

  const v = q.get('view') || 'hero';
  const preset = (VIEWS[id] || {})[v];
  const cv = preset || (v.includes(',') ? v.split(',').map(Number) : [ctr.x - 80, ctr.y + 20, ctr.z + 40, ctr.x, ctr.y, ctr.z]);
  const camera = new THREE.PerspectiveCamera(Number(q.get('fov') || 55), W / H, 0.3, 5000);
  camera.position.set(cv[0], cv[1], cv[2]); camera.lookAt(cv[3], cv[4], cv[5]);
  if (q.get('relh') === '1') { camera.position.y += heightAt(cv[0], cv[2]); }
  renderer.render(scene, camera);
  const info = renderer.info.render;
  window.__T3B = { ok: true, ms, tris: obj.userData.triangles, calls: obj.children.length, colliders: colliders.length, frameTris: info.triangles };
  document.title = 'ready';
}
main().catch((e) => { window.__T3B = { ok: false, err: String(e.stack || e) }; document.title = 'error'; });
