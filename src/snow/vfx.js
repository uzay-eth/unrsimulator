// Instanced 3D visuals for snowball fights (Lane S):
//   1. Snowball projectiles + held/packed snowballs (1 InstancedMesh, cap 112, SNOWBALL_VIS_RADIUS = 7 cm)
//   2. Snow trails, scoop powder spray & crisp impact bursts (1 InstancedMesh, cap 512)
//   3. Persistent character/snowman/ground/wall snow splat marks (1 InstancedMesh, cap 140)
//   4. Aiming arc trajectory dots (1 InstancedMesh, cap 18) + crisp slope-aligned Landing Mark ring (1 Mesh)
// Every InstancedMesh hides itself (visible = false, 0 draw calls) when count === 0.
import { SNOWBALL_VIS_RADIUS } from './pose.js';
import { filterSubtleArcPoints } from './throw2.js';
// Scene-adaptive colours take tint directly from AtmosphereHemi & scene.fog (classic + realm + real).

const MAX_BALLS = 112;
const MAX_PARTICLES = 512;
const MAX_SPLATS = 140;
const MAX_ARC_DOTS = 18;

// Hand-packed snowball (SNOWBALL_VIS_RADIUS = 7 cm at scale 1: the size it has in the hand, while packed and in flight;
// big enough to read from the third-person camera, smooth subdivision 2)
function makeSnowballGeo(THREE) {
  const geo = new THREE.IcosahedronGeometry(SNOWBALL_VIS_RADIUS, 2);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n = 1 + 0.04 * Math.sin(x * 53 + y * 41) * Math.cos(z * 47);
    pos.setXYZ(i, x * n, y * n, z * n);
  }
  geo.computeVertexNormals();
  return geo;
}

// Sculpted multi-lobe flattened snow splat cluster (works on characters, snowmen, walls, and ground!)
function makeSplatGeo(THREE) {
  const parts = [
    { r: 0.145, pos: [0, 0, 0.01], scl: [1.15, 0.96, 0.28] },
    { r: 0.088, pos: [0.11, 0.06, 0.012], scl: [1.0, 0.9, 0.26] },
    { r: 0.082, pos: [-0.10, -0.07, 0.010], scl: [1.05, 0.85, 0.26] },
    { r: 0.062, pos: [-0.08, 0.10, 0.012], scl: [0.95, 0.95, 0.24] },
    { r: 0.055, pos: [0.09, -0.10, 0.010], scl: [1.0, 0.88, 0.24] },
  ];
  const posArr = [];
  const nrmArr = [];
  const idxArr = [];
  let base = 0;
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (const p of parts) {
    const g = new THREE.IcosahedronGeometry(p.r, 0);
    const pa = g.getAttribute('position');
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const na = g.getAttribute('normal');
    for (let i = 0; i < pa.count; i++) {
      v.fromBufferAttribute(pa, i);
      n.fromBufferAttribute(na, i);
      posArr.push(v.x * p.scl[0] + p.pos[0], v.y * p.scl[1] + p.pos[1], v.z * p.scl[2] + p.pos[2]);
      n.set(n.x / p.scl[0], n.y / p.scl[1], n.z / p.scl[2]).normalize();
      nrmArr.push(n.x, n.y, n.z);
    }
    const gi = g.getIndex();
    if (gi) {
      for (let i = 0; i < gi.count; i++) idxArr.push(base + gi.getX(i));
    } else {
      for (let i = 0; i < pa.count; i++) idxArr.push(base + i);
    }
    base += pa.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nrmArr, 3));
  out.setIndex(idxArr);
  out.computeBoundingSphere();
  return out;
}

// Crisp concentric landing mark (outer target ring + center dot, facing +Y so it conforms to terrain normals)
// Two-tone so it reads on snow, grass and paving: a dark band under a bright ring, a bright dot with a dark rim.
// Drawn in this order (dark first) with depth test off, so the terrain never buries it.
function makeLandingMarkGeo(THREE) {
  const DARK = [0.03, 0.08, 0.14];
  const LIGHT = [1, 1, 1];
  const parts = [
    [new THREE.RingGeometry(0.36, 0.68, 40), DARK],
    [new THREE.CircleGeometry(0.17, 24), DARK],
    [new THREE.RingGeometry(0.43, 0.60, 40), LIGHT],
    [new THREE.CircleGeometry(0.11, 24), LIGHT],
  ];

  const pos = [];
  const col = [];
  const idx = [];
  let base = 0;
  for (const [g, c] of parts) {
    g.rotateX(-Math.PI * 0.5);
    const pa = g.getAttribute('position');
    for (let i = 0; i < pa.count; i++) { pos.push(pa.getX(i), pa.getY(i), pa.getZ(i)); col.push(c[0], c[1], c[2]); }
    const gi = g.getIndex();
    if (gi) for (let i = 0; i < gi.count; i++) idx.push(base + gi.getX(i));
    else for (let i = 0; i < pa.count; i++) idx.push(base + i);
    base += pa.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  out.setIndex(idx);
  out.computeVertexNormals();
  out.computeBoundingSphere();
  return out;
}

export function createSnowVFX(ctx) {
  const THREE = ctx.THREE;
  const group = new THREE.Group();
  group.name = 'snow:vfx';
  ctx.scene.add(group);

  const ballMat = new THREE.MeshStandardMaterial({
    color: 0xf8fbff,
    roughness: 0.72,
    metalness: 0.02,
  });
  const puffMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0,
  });
  const splatMat = new THREE.MeshStandardMaterial({
    color: 0xf4f9ff,
    roughness: 0.88,
    metalness: 0.01,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const arcMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    toneMapped: false,
  });
  // dark rim behind each arc dot (inverted hull), so the arc reads against sky, snow and lit walls alike
  const arcRimMat = new THREE.MeshBasicMaterial({
    color: 0x0a1a2a,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    side: THREE.BackSide,
    toneMapped: false,
  });
  const markMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    depthTest: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  // 1. Projectiles + held/packing snowballs
  const ballGeo = makeSnowballGeo(THREE);
  const ballMesh = new THREE.InstancedMesh(ballGeo, ballMat, MAX_BALLS);
  ballMesh.name = 'snow:balls';
  ballMesh.count = 0;
  ballMesh.visible = false;
  ballMesh.frustumCulled = false;
  ballMesh.castShadow = ctx.quality === 'high';
  ballMesh.receiveShadow = true;
  ballMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(ballMesh);

  // 2. Trail, scoop spray & impact burst puffs (finer, less blocky flakes)
  const puffGeo = new THREE.IcosahedronGeometry(0.044, 0);
  const puffMesh = new THREE.InstancedMesh(puffGeo, puffMat, MAX_PARTICLES);
  puffMesh.name = 'snow:bursts';
  puffMesh.count = 0;
  puffMesh.visible = false;
  puffMesh.frustumCulled = false;
  puffMesh.castShadow = false;
  puffMesh.receiveShadow = false;
  puffMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  puffMesh.setColorAt(0, new THREE.Color(0xffffff));
  group.add(puffMesh);

  // 3. Persistent character/object/ground snow marks
  const splatGeo = makeSplatGeo(THREE);
  const splatMesh = new THREE.InstancedMesh(splatGeo, splatMat, MAX_SPLATS);
  splatMesh.name = 'snow:splats';
  splatMesh.count = 0;
  splatMesh.visible = false;
  splatMesh.frustumCulled = false;
  splatMesh.castShadow = false;
  splatMesh.receiveShadow = true;
  splatMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(splatMesh);

  // 4. Aiming arc dots + slope-conforming ground landing mark
  const arcGeo = new THREE.SphereGeometry(0.07, 8, 6);
  const arcRimGeo = new THREE.SphereGeometry(0.105, 8, 6);
  const arcMesh = new THREE.InstancedMesh(arcGeo, arcMat, MAX_ARC_DOTS);
  arcMesh.name = 'snow:aim-arc';
  arcMesh.count = 0;
  arcMesh.visible = false;
  arcMesh.frustumCulled = false;
  arcMesh.castShadow = false;
  arcMesh.receiveShadow = false;
  arcMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(arcMesh);
  const arcRim = new THREE.InstancedMesh(arcRimGeo, arcRimMat, MAX_ARC_DOTS);
  arcRim.name = 'snow:aim-arc-rim';
  arcRim.instanceMatrix = arcMesh.instanceMatrix; // same dots, drawn as a dark rim
  arcRim.count = 0;
  arcRim.visible = false;
  arcRim.frustumCulled = false;
  arcRim.castShadow = false;
  arcRim.receiveShadow = false;
  arcRim.renderOrder = 3;
  arcMesh.renderOrder = 4;
  group.add(arcRim);

  const markGeo = makeLandingMarkGeo(THREE);
  const markMesh = new THREE.Mesh(markGeo, markMat);
  markMesh.name = 'snow:aim-mark';
  markMesh.visible = false;
  markMesh.frustumCulled = false;
  markMesh.renderOrder = 6;
  group.add(markMesh);

  // 5. Throw2 3D target chest beacon ring (visible ONLY when Throw2 locks onto a target)
  const beaconGeo = (() => {
    const DARK = [0.03, 0.08, 0.14];
    const LIGHT = [1, 1, 1];
    const parts = [
      [new THREE.RingGeometry(0.32, 0.45, 32), DARK],
      [new THREE.RingGeometry(0.35, 0.41, 32), LIGHT],
    ];
    const pos = [], col = [], idx = [];
    let base = 0;
    for (const [g, c] of parts) {
      const pa = g.getAttribute('position');
      for (let i = 0; i < pa.count; i++) { pos.push(pa.getX(i), pa.getY(i), pa.getZ(i)); col.push(c[0], c[1], c[2]); }
      const gi = g.getIndex();
      if (gi) for (let i = 0; i < gi.count; i++) idx.push(base + gi.getX(i));
      else for (let i = 0; i < pa.count; i++) idx.push(base + i);
      base += pa.count;
      g.dispose();
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    out.setIndex(idx);
    out.computeBoundingSphere();
    return out;
  })();
  const beaconMat = new THREE.MeshBasicMaterial({
    color: 0x63e8ff,
    vertexColors: true,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    depthTest: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const beaconMesh = new THREE.Mesh(beaconGeo, beaconMat);
  beaconMesh.name = 'snow:aim-beacon';
  beaconMesh.visible = false;
  beaconMesh.frustumCulled = false;
  beaconMesh.renderOrder = 7;
  group.add(beaconMesh);

  // 6. Throw2 3D expanding hit impact shockwave rings (pooled, 0 draw calls when idle)
  const impactRingGeo = new THREE.RingGeometry(0.36, 0.48, 28);
  const impactRings = Array.from({ length: 6 }, () => {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x7befff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(impactRingGeo, mat);
    mesh.name = 'snow:hit-ring';
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 8;
    group.add(mesh);
    return { active: false, mesh, mat, x: 0, y: 0, z: 0, age: 0, dur: 0.34, duel: false };
  });
  let nextRingIdx = 0;

  const particles = Array.from({ length: MAX_PARTICLES }, () => ({
    active: false,
    x: 0, y: 0, z: 0,
    vx: 0, vy: 0, vz: 0,
    age: 0, life: 0.45,
    size: 1, spin: 0, rot: 0,
    grav: 10, drag: 2.6,
    tint: 0,
  }));
  let nextParticleIdx = 0;

  const splats = []; // active splat entries (max MAX_SPLATS)

  const _m = new THREE.Matrix4();
  const _p = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _qRoll = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _s = new THREE.Vector3();
  const _up = new THREE.Vector3(0, 1, 0);
  const _zAxis = new THREE.Vector3(0, 0, 1);
  const _nrm = new THREE.Vector3();
  const _col = new THREE.Color();
  const _white = new THREE.Color(0xf8fbff);
  const _ice = new THREE.Color(0xcce6ff);
  const _sceneTint = new THREE.Color(0xf4f8fc);
  const _lockPt = [0, 0, 0];
  const _arcPlain = new THREE.Color(0xf0f8ff);
  const _arcLock = new THREE.Color(0x63e8ff);
  const _arcDuel = new THREE.Color(0xffd166);
  const _arcBlocked = new THREE.Color(0x9fb5cb);
  const _ringCyan = new THREE.Color(0x7befff);
  const _ringGold = new THREE.Color(0xffd166);

  let hemiLight = null;
  function findHemi() {
    if (hemiLight && hemiLight.parent === ctx.scene) return hemiLight;
    hemiLight = null;
    for (const ch of ctx.scene.children) {
      if (ch.isHemisphereLight || ch.name === 'AtmosphereHemi') { hemiLight = ch; break; }
    }
    return hemiLight;
  }

  function sampleSceneTint() {
    const hemi = findHemi();
    const fog = ctx.scene.fog?.color;
    _sceneTint.setHex(0xf4f8fc);
    if (hemi?.color) _sceneTint.lerp(hemi.color, 0.24);
    if (fog) _sceneTint.lerp(fog, 0.16);
    const maxC = Math.max(_sceneTint.r, _sceneTint.g, _sceneTint.b, 0.01);
    const lift = Math.min(1.0, 0.94 / maxC);
    if (lift > 1.0 && (ctx.nightFactor?.() || 0) < 0.5) {
      _sceneTint.multiplyScalar(Math.min(1.15, lift));
    }
    return _sceneTint;
  }

  function allocParticle() {
    for (let k = 0; k < MAX_PARTICLES; k++) {
      const idx = (nextParticleIdx + k) % MAX_PARTICLES;
      if (!particles[idx].active) {
        nextParticleIdx = (idx + 1) % MAX_PARTICLES;
        return particles[idx];
      }
    }
    const p = particles[nextParticleIdx];
    nextParticleIdx = (nextParticleIdx + 1) % MAX_PARTICLES;
    return p;
  }

  function spawnTrailPuff(x, y, z, vx, vy, vz) {
    // Ultra-fine wispy frost dust (~7-9 mm micro-flakes, short life) so one throw always reads as ONE snowball
    const p = allocParticle();
    p.active = true;
    p.x = x + (Math.random() - 0.5) * 0.025;
    p.y = y + (Math.random() - 0.5) * 0.025;
    p.z = z + (Math.random() - 0.5) * 0.025;
    p.vx = vx * 0.03 + (Math.random() - 0.5) * 0.25;
    p.vy = vy * 0.03 + 0.12 + Math.random() * 0.14;
    p.vz = vz * 0.03 + (Math.random() - 0.5) * 0.25;
    p.age = 0;
    p.life = 0.09 + Math.random() * 0.05;
    p.size = 0.14 + Math.random() * 0.08;
    p.rot = Math.random() * 6.28;
    p.spin = (Math.random() - 0.5) * 5;
    p.grav = 1.2;
    p.drag = 4.5;
    p.tint = Math.random() * 0.35;
  }

  function spawnScoopPuffs(x, y, z, count = 10) {
    const n = ctx.quality === 'low' ? Math.max(5, Math.round(count * 0.6)) : count;
    for (let i = 0; i < n; i++) {
      const p = allocParticle();
      const theta = Math.random() * Math.PI * 2;
      const spd = 0.6 + Math.random() * 1.4;
      p.active = true;
      p.x = x + (Math.random() - 0.5) * 0.24;
      p.y = y + 0.06 + Math.random() * 0.12;
      p.z = z + (Math.random() - 0.5) * 0.24;
      p.vx = Math.cos(theta) * spd;
      p.vy = 1.1 + Math.random() * 1.2;
      p.vz = Math.sin(theta) * spd;
      p.age = 0;
      p.life = 0.32 + Math.random() * 0.24;
      p.size = 0.55 + Math.random() * 0.55;
      p.rot = Math.random() * 6.28;
      p.spin = (Math.random() - 0.5) * 8;
      p.grav = 7.5;
      p.drag = 2.8;
      p.tint = Math.random() * 0.35;
    }
  }

  function spawnBurst(x, y, z, count = 22, power = 1.0) {
    const n = ctx.quality === 'low' ? Math.max(10, Math.round(count * 0.65)) : count;
    for (let i = 0; i < n; i++) {
      const p = allocParticle();
      const theta = Math.random() * Math.PI * 2;
      const elev = (Math.random() - 0.12) * Math.PI * 0.62;
      const spd = (1.5 + Math.random() * 3.6) * power;
      const ch = Math.cos(elev);
      p.active = true;
      p.x = x + (Math.random() - 0.5) * 0.10;
      p.y = y + (Math.random() - 0.5) * 0.10;
      p.z = z + (Math.random() - 0.5) * 0.10;
      p.vx = Math.cos(theta) * ch * spd;
      p.vy = Math.sin(elev) * spd + 1.3;
      p.vz = Math.sin(theta) * ch * spd;
      p.age = 0;
      p.life = 0.34 + Math.random() * 0.34;
      p.size = (0.52 + Math.random() * 0.72) * (i < 4 ? 1.22 : 0.9);
      p.rot = Math.random() * 6.28;
      p.spin = (Math.random() - 0.5) * 10;
      p.grav = 10.5;
      p.drag = 2.8;
      p.tint = Math.random() * 0.45;
    }
  }

  // Attach a persistent snow mark to a character, snowman, fort, wall, or ground surface!
  // For ground marks pass surfaceNormal: [nx, ny, nz] (default null -> vertical yaw billboard / character track).
  function addSplat({
    key = null,
    x, y, z,
    offsetY = 1.15,
    offsetFwd = 0.19,
    offsetSide = 0,
    yaw = 0,
    scale = 1.0,
    surfaceNormal = null,
    duration = 4.8,
    trackFn = null,
  }) {
    if (key) {
      let same = 0;
      let oldestIdx = -1;
      for (let i = 0; i < splats.length; i++) {
        if (splats[i].key === key) {
          same++;
          if (oldestIdx < 0) oldestIdx = i;
        }
      }
      if (same >= 3 && oldestIdx >= 0) splats.splice(oldestIdx, 1);
    }
    if (splats.length >= MAX_SPLATS) splats.shift();
    splats.push({
      key: key || null,
      x, y, z,
      offsetY,
      offsetFwd,
      offsetSide,
      yaw,
      scale,
      surfaceNormal: surfaceNormal ? [surfaceNormal[0], surfaceNormal[1], surfaceNormal[2]] : null,
      roll: (Math.random() - 0.5) * 3.14,
      age: 0,
      duration,
      trackFn,
    });
  }

  function clearSplatsForKey(key) {
    for (let i = splats.length - 1; i >= 0; i--) {
      if (splats[i].key === key) splats.splice(i, 1);
    }
  }

  function spawnImpactRing(x, y, z, duel = false) {
    const r = impactRings[nextRingIdx];
    nextRingIdx = (nextRingIdx + 1) % impactRings.length;
    r.active = true;
    r.x = x; r.y = y; r.z = z;
    r.age = 0;
    r.dur = duel ? 0.38 : 0.30;
    r.duel = !!duel;
    r.mat.color.copy(duel ? _ringGold : _ringCyan);
    r.mat.opacity = 0.95;
    r.mesh.position.set(x, y, z);
    r.mesh.scale.set(0.45, 0.45, 0.45);
    r.mesh.visible = true;
  }

  function clearAll() {
    for (let i = 0; i < MAX_PARTICLES; i++) particles[i].active = false;
    for (let i = 0; i < impactRings.length; i++) {
      impactRings[i].active = false;
      impactRings[i].mesh.visible = false;
    }
    splats.length = 0;
    ballMesh.count = 0;
    ballMesh.visible = false;
    puffMesh.count = 0;
    puffMesh.visible = false;
    splatMesh.count = 0;
    splatMesh.visible = false;
    updateAimArc(null);
  }

  // lockTarget (optional, {x, y?, z}): the aim target; `tone`: 'plain' | 'target' | 'duel' | 'blocked';
  // `showBeacon`: draws 3D chest ring around locked target; `subtle`: boolean or options object
  // `{ subtle, excludeScreen, project, minTargetDistM, maxFraction }` for Throw2's short faint arc so lob height
  // and distance stay readable without any dot crossing inside the open-center reticle or covering the target.
  function updateAimArc(arcData, locked = false, lockTarget = null, tone = null, showBeacon = false, subtle = false) {
    if (!arcData || !arcData.points?.length) {
      arcMesh.count = 0;
      arcMesh.visible = false;
      arcRim.count = 0;
      arcRim.visible = false;
      markMesh.visible = false;
      beaconMesh.visible = false;
      return;
    }
    const subtleOpts = (subtle && typeof subtle === 'object') ? subtle : null;
    const isSubtle = subtleOpts ? (subtleOpts.subtle !== false) : !!subtle;
    const useCol = tone === 'duel' ? _arcDuel
      : tone === 'blocked' ? _arcBlocked
      : (tone === 'target' || locked) ? _arcLock
      : _arcPlain;
    arcMat.color.copy(useCol);
    arcMat.opacity = isSubtle ? 0.54 : 0.95;
    arcRimMat.opacity = isSubtle ? 0.14 : 0.55;
    markMat.color.copy(useCol);
    const rawPts = arcData.points;
    const pts = isSubtle
      ? filterSubtleArcPoints(rawPts, {
        locked: !!locked,
        maxFraction: subtleOpts?.maxFraction ?? 0.58,
        targetPos: locked ? lockTarget : null,
        minTargetDistM: subtleOpts?.minTargetDistM ?? 1.8,
        excludeScreen: subtleOpts?.excludeScreen ?? null,
        project: subtleOpts?.project ?? null,
      })
      : rawPts;
    let n = 0;
    for (let i = 0; i < pts.length && n < MAX_ARC_DOTS; i++) {
      const pt = pts[i];
      const frac = (i + 1) / (pts.length + 1);
      const sc = isSubtle
        ? (0.52 - frac * 0.24)
        : (0.72 + Math.sin(frac * Math.PI) * 0.46);
      _p.set(pt[0], pt[1], pt[2]);
      _q.identity();
      _s.set(sc, sc, sc);
      _m.compose(_p, _q, _s);
      arcMesh.setMatrixAt(n++, _m);
    }
    arcMesh.count = n;
    arcMesh.visible = n > 0;
    arcRim.count = n;
    arcRim.visible = n > 0;
    if (n > 0) arcMesh.instanceMatrix.needsUpdate = true;

    const lockOk = locked && lockTarget && Number.isFinite(lockTarget.x) && Number.isFinite(lockTarget.z) && typeof ctx.heightAt === 'function';
    if (arcData.landing || lockOk) {
      let lp = arcData.landing;
      if (lockOk) {
        _lockPt[0] = lockTarget.x; _lockPt[1] = ctx.heightAt(lockTarget.x, lockTarget.z); _lockPt[2] = lockTarget.z;
        lp = _lockPt;
      }
      markMesh.position.set(lp[0], lp[1] + 0.05, lp[2]);
      if (ctx.normalAt) {
        const normal = ctx.normalAt(lp[0], lp[2]);
        markMesh.quaternion.setFromUnitVectors(_up, normal);
      } else {
        markMesh.quaternion.identity();
      }
      // grows with distance so a far landing point stays readable at phone size
      const cam = ctx.camera;
      const dist = cam ? cam.position.distanceTo(markMesh.position) : 10;
      const ms = Math.min(2.4, Math.max(1, dist / 12)) * (locked ? 1.2 : 1.0);
      markMesh.scale.set(ms, ms, ms);
      markMesh.visible = true;
    } else {
      markMesh.visible = false;
    }

    if (showBeacon && locked && lockTarget && Number.isFinite(lockTarget.x) && Number.isFinite(lockTarget.y) && Number.isFinite(lockTarget.z)) {
      beaconMat.color.copy(useCol);
      beaconMesh.position.set(lockTarget.x, lockTarget.y, lockTarget.z);
      if (ctx.camera) {
        beaconMesh.quaternion.copy(ctx.camera.quaternion);
        const dist = ctx.camera.position.distanceTo(beaconMesh.position);
        const bs = Math.min(1.85, Math.max(0.85, dist / 14));
        beaconMesh.scale.set(bs, bs, bs);
      } else {
        beaconMesh.scale.set(1, 1, 1);
      }
      beaconMesh.visible = true;
    } else {
      beaconMesh.visible = false;
    }
  }

  function update(dt, projectiles, nightFactor, handBalls = []) {
    const tint = sampleSceneTint();
    ballMat.color.copy(_white).lerp(tint, 0.08);
    splatMat.color.copy(_white).lerp(tint, 0.10);
    if (nightFactor > 0.01) {
      ballMat.emissive.copy(tint);
      ballMat.emissiveIntensity = Math.max(0.18 * (1 - nightFactor), nightFactor * 0.28);
      puffMat.emissive.copy(tint);
      puffMat.emissiveIntensity = Math.max(0.15 * (1 - nightFactor), nightFactor * 0.22);
      splatMat.emissive.copy(tint);
      splatMat.emissiveIntensity = Math.max(0.14 * (1 - nightFactor), nightFactor * 0.20);
    } else {
      ballMat.emissive.setHex(0xf2f6fb);
      ballMat.emissiveIntensity = 0.22;
      puffMat.emissive.setHex(0xf4f8fc);
      puffMat.emissiveIntensity = 0.18;
      splatMat.emissive.setHex(0xeff4fa);
      splatMat.emissiveIntensity = 0.16;
    }

    // 1. Projectiles + held/packed snowballs in hands (1 single draw call!)
    let bn = 0;
    for (let i = 0; i < projectiles.length && bn < MAX_BALLS; i++) {
      const b = projectiles[i];
      // the frame a ball leaves the hand it is drawn AT the hand (its origin), then it flies
      if (!b.vfxShown) {
        b.vfxShown = true;
        _p.set(b.ox ?? b.x, b.oy ?? b.y, b.oz ?? b.z);
      } else {
        _p.set(b.x, b.y, b.z);
      }
      _e.set(b.age * 9, b.age * 7, b.age * 5);
      _q.setFromEuler(_e);
      const sc = b.scale || 1;
      _s.set(sc, sc, sc);
      _m.compose(_p, _q, _s);
      ballMesh.setMatrixAt(bn++, _m);
    }
    for (let i = 0; i < handBalls.length && bn < MAX_BALLS; i++) {
      const hb = handBalls[i];
      if (!hb?.pos) continue;
      _p.copy(hb.pos);
      _q.identity();
      const sc = hb.scale || 1;
      _s.set(sc, sc, sc);
      _m.compose(_p, _q, _s);
      ballMesh.setMatrixAt(bn++, _m);
    }
    ballMesh.count = bn;
    ballMesh.visible = bn > 0;
    if (bn > 0) ballMesh.instanceMatrix.needsUpdate = true;

    // 2. Particles
    let pn = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = particles[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) { p.active = false; continue; }
      const d = Math.exp(-p.drag * dt);
      p.vx *= d; p.vz *= d;
      p.vy = p.vy * d - p.grav * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rot += p.spin * dt;
      const u = p.age / p.life;
      const sc = p.size * (u < 0.15 ? 0.5 + (u / 0.15) * 0.5 : Math.max(0.01, 1 - (u - 0.15) / 0.85));
      _p.set(p.x, p.y, p.z);
      _e.set(p.rot, p.rot * 0.7, 0);
      _q.setFromEuler(_e);
      _s.set(sc, sc, sc);
      _m.compose(_p, _q, _s);
      puffMesh.setMatrixAt(pn, _m);
      _col.copy(_white).lerp(_ice, p.tint).lerp(tint, 0.20);
      puffMesh.setColorAt(pn, _col);
      pn++;
    }
    puffMesh.count = pn;
    puffMesh.visible = pn > 0;
    if (pn > 0) {
      puffMesh.instanceMatrix.needsUpdate = true;
      puffMesh.instanceColor.needsUpdate = true;
    }

    // 3. Persistent Splats (characters, targets, forts, walls & ground marks!)
    let sn = 0;
    for (let i = splats.length - 1; i >= 0; i--) {
      const sp = splats[i];
      sp.age += dt;
      if (sp.age >= sp.duration) {
        splats.splice(i, 1);
        continue;
      }
      if (sp.trackFn) {
        const tr = sp.trackFn();
        if (tr) {
          const rotY = tr.heading - Math.PI * 0.5;
          const fx = -Math.sin(rotY), fz = -Math.cos(rotY);
          const rx = Math.cos(rotY), rz = -Math.sin(rotY);
          sp.x = tr.x + fx * sp.offsetFwd + rx * sp.offsetSide;
          sp.y = tr.y + sp.offsetY;
          sp.z = tr.z + fz * sp.offsetFwd + rz * sp.offsetSide;
          sp.yaw = rotY;
        } else {
          splats.splice(i, 1);
          continue;
        }
      }
      const rem = sp.duration - sp.age;
      const pop = sp.age < 0.10 ? 0.45 + (sp.age / 0.10) * 0.85 : (sp.age < 0.20 ? 1.30 - ((sp.age - 0.10) / 0.10) * 0.12 : 1.18);
      const melt = rem < 1.0 ? Math.max(0.02, rem / 1.0) : 1.0;
      const sc = pop * melt * (sp.scale || 1.0);
      _p.set(sp.x, sp.y, sp.z);
      if (sp.surfaceNormal) {
        _nrm.set(sp.surfaceNormal[0], sp.surfaceNormal[1], sp.surfaceNormal[2]).normalize();
        _q.setFromUnitVectors(_zAxis, _nrm);
        _qRoll.setFromAxisAngle(_nrm, sp.roll);
        _q.premultiply(_qRoll);
      } else {
        _e.set(0, sp.yaw, sp.roll);
        _q.setFromEuler(_e);
      }
      _s.set(sc, sc, sc);
      _m.compose(_p, _q, _s);
      splatMesh.setMatrixAt(sn++, _m);
    }
    splatMesh.count = sn;
    splatMesh.visible = sn > 0;
    if (sn > 0) splatMesh.instanceMatrix.needsUpdate = true;

    // 4. Expanding 3D hit impact shockwave rings (Throw2)
    for (let i = 0; i < impactRings.length; i++) {
      const r = impactRings[i];
      if (!r.active) continue;
      r.age += dt;
      if (r.age >= r.dur) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const u = r.age / r.dur;
      const ease = 1 - (1 - u) * (1 - u);
      const sc = 0.45 + ease * (r.duel ? 2.1 : 1.65);
      r.mesh.scale.set(sc, sc, sc);
      r.mat.opacity = (1 - u) * 0.92;
      if (ctx.camera) r.mesh.quaternion.copy(ctx.camera.quaternion);
    }

    return tint;
  }

  const onQuality = (e) => {
    ballMesh.castShadow = (e?.detail?.quality || ctx.quality) === 'high';
  };
  ctx.events?.addEventListener?.('quality', onQuality);

  return {
    group,
    spawnTrailPuff,
    spawnScoopPuffs,
    spawnBurst,
    spawnImpactRing,
    addSplat,
    clearSplatsForKey,
    clearAll,
    updateAimArc,
    update,
    get counts() {
      let rings = 0;
      for (let i = 0; i < impactRings.length; i++) if (impactRings[i].active) rings++;
      return {
        balls: ballMesh.count,
        particles: puffMesh.count,
        splats: splatMesh.count,
        arc: arcMesh.count,
        mark: markMesh.visible ? 1 : 0,
        beacon: beaconMesh.visible ? 1 : 0,
        rings,
      };
    },
    dispose() {
      ctx.events?.removeEventListener?.('quality', onQuality);
      ctx.scene.remove(group);
      ballGeo.dispose(); ballMat.dispose();
      puffGeo.dispose(); puffMat.dispose();
      splatGeo.dispose(); splatMat.dispose();
      arcGeo.dispose(); arcMat.dispose(); arcRimGeo.dispose(); arcRimMat.dispose();
      markGeo.dispose(); markMat.dispose();
      beaconGeo.dispose(); beaconMat.dispose();
      impactRingGeo.dispose();
      for (let i = 0; i < impactRings.length; i++) impactRings[i].mat.dispose();
      splats.length = 0;
    },
  };
}
