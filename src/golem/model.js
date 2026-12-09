// Original low-poly 3D Giant Snow Golem, shockwave ground ring, and instanced snow/ice particle pool.
// Hard budget: <= 5 draw calls total (1 merged body/head/crown/scarf mesh + 2 articulated boulder arms
// + 1 shockwave ring + 1 InstancedMesh particle pool of 96 shards), castShadow = false on all meshes, 0 extra lights.
import * as THREE from 'three';
import { GOLEM_BODY_RADIUS, GOLEM_HEIGHT, GOLEM_WAVE_RADIUS } from '../../shared/golem.js';

const PARTICLE_POOL = 96;

class FacetedBuilder {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.col = [];
    this.idx = [];
    this.vCount = 0;
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this._n = new THREE.Vector3();
    this._nm = new THREE.Matrix3();
    this._c = new THREE.Color();
    this._e = new THREE.Euler();
  }

  add(geo, hex, pos = [0, 0, 0], rot = null, scl = null, shadeAmp = 0.14) {
    const pAttr = geo.getAttribute('position');
    if (!pAttr) { geo.dispose(); return this; }
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    const nAttr = geo.getAttribute('normal');
    this._p.set(pos[0], pos[1], pos[2]);
    if (rot) { this._e.set(rot[0], rot[1], rot[2]); this._q.setFromEuler(this._e); }
    else this._q.identity();
    if (scl) this._s.set(scl[0], scl[1], scl[2]);
    else this._s.set(1, 1, 1);
    this._m.compose(this._p, this._q, this._s);
    this._nm.getNormalMatrix(this._m);

    this._c.setHex(hex);
    const cr = this._c.r, cg = this._c.g, cb = this._c.b;
    const base = this.vCount;
    for (let i = 0; i < pAttr.count; i++) {
      this._v.fromBufferAttribute(pAttr, i).applyMatrix4(this._m);
      this._n.fromBufferAttribute(nAttr, i).applyMatrix3(this._nm).normalize();
      const shade = (1 - shadeAmp * 0.65) + shadeAmp * (this._n.y * 0.5 + 0.5);
      this.pos.push(this._v.x, this._v.y, this._v.z);
      this.nrm.push(this._n.x, this._n.y, this._n.z);
      this.col.push(Math.min(1, cr * shade), Math.min(1, cg * shade), Math.min(1, cb * shade));
    }
    const gIdx = geo.getIndex();
    if (gIdx) {
      for (let i = 0; i < gIdx.count; i++) this.idx.push(base + gIdx.getX(i));
    } else {
      for (let i = 0; i < pAttr.count; i++) this.idx.push(base + i);
    }
    this.vCount += pAttr.count;
    geo.dispose();
    return this;
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.addGroup(0, this.idx.length, 0);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

/**
 * Merged main body of the Giant Snow Golem (~6.8 m tall, ~3.9x player height, facing +z in local frame):
 * grounded contact shadow disc & jagged frost-ice base ring, colossal snow-drift skirt, broad glacier-armored
 * torso with chest crystal core, woven Nevada cobalt Golem Scarf, glowing ice-crystal eyes, charcoal grin,
 * and towering 5-spire Frost Crown. 1 draw call, castShadow = false.
 */
export function buildGolemBodyGeometry() {
  const b = new FacetedBuilder();
  const snowHi = 0xf4f9ff;
  const snowMid = 0xe1eef9;
  const snowShadow = 0xc2d8ee;
  const iceHi = 0xdff8ff;
  const iceMain = 0x76d6f5;
  const iceDeep = 0x2a7ab8;
  const groundShadow = 0x223344;
  const scarfMain = 0x2f6aa3;
  const scarfTrim = 0x9ce7ff;
  const coal = 0x1e2530;

  // 0. Scaled ground contact shadow disc + jagged frost-ice perimeter ring (baked in: 0 extra draw calls)
  b.add(new THREE.CylinderGeometry(2.72, 2.96, 0.05, 18), groundShadow, [0, 0.025, 0], null, null, 0.02);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const r = 2.96;
    b.add(new THREE.BoxGeometry(1.42, 0.08, 0.48), i % 2 === 0 ? iceMain : iceHi, [Math.cos(a) * r, 0.05, Math.sin(a) * r], [0, -a + Math.PI / 2, 0], null, 0.05);
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.2;
    const r = 2.74;
    b.add(new THREE.ConeGeometry(0.28, 0.92, 5), i % 2 === 0 ? iceHi : iceMain, [Math.cos(a) * r, 0.34, Math.sin(a) * r], [Math.sin(a) * 0.42, -a, -Math.cos(a) * 0.42], null, 0.06);
  }

  // 1. Snowdrift skirt & colossal faceted lower boulder (feet grounded at y = 0)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.18;
    const r = 2.02;
    b.add(new THREE.DodecahedronGeometry(0.84, 0), snowShadow, [Math.cos(a) * r, 0.34, Math.sin(a) * r], [0.1, a, 0.08], [1.22, 0.50, 1.04]);
  }
  b.add(new THREE.IcosahedronGeometry(2.12, 1), snowMid, [0, 1.48, 0], [0, 0.3, 0], [1.06, 0.76, 0.98]);
  // Faceted glacier waist belt separating lower boulder from broad heroic chest
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.52;
    const r = 1.82;
    b.add(new THREE.OctahedronGeometry(0.36, 0), iceDeep, [Math.cos(a) * r, 2.52, Math.sin(a) * r], [0.15, a, 0.2], [1.25, 0.65, 0.72], 0.08);
  }

  // 2. Broad heroic glacier-armored torso + glowing glacier chest core
  b.add(new THREE.IcosahedronGeometry(1.78, 1), snowHi, [0, 3.58, 0.06], [0, -0.2, 0], [1.15, 0.94, 0.92]);
  // Glacier core gem & crystal chest ribs embedded in front (+z)
  b.add(new THREE.OctahedronGeometry(0.62, 0), iceMain, [0, 3.62, 1.60], [0.14, 0, Math.PI / 4], [0.95, 1.32, 0.55], 0.06);
  b.add(new THREE.OctahedronGeometry(0.36, 0), iceHi, [0, 3.66, 1.80], [0.1, 0, 0], [0.85, 1.15, 0.45], 0.04);
  for (const side of [-1, 1]) {
    b.add(new THREE.BoxGeometry(0.56, 0.18, 0.24), iceDeep, [side * 0.86, 3.86, 1.44], [0.1, -side * 0.32, side * 0.22], null, 0.08);
    b.add(new THREE.BoxGeometry(0.46, 0.16, 0.22), iceMain, [side * 0.76, 3.38, 1.48], [0.12, -side * 0.28, side * 0.15], null, 0.06);
  }

  // Towering glacier-ice shoulder pauldrons
  for (const side of [-1, 1]) {
    b.add(new THREE.ConeGeometry(0.52, 1.56, 5), iceMain, [side * 1.76, 4.66, -0.06], [0.12, side * 0.4, -side * 0.48], null, 0.08);
    b.add(new THREE.ConeGeometry(0.36, 1.12, 5), iceHi, [side * 2.08, 4.40, 0.24], [0.22, side * 0.2, -side * 0.78], null, 0.06);
    b.add(new THREE.ConeGeometry(0.38, 1.18, 5), iceDeep, [side * 1.46, 4.74, -0.44], [-0.28, 0, -side * 0.34], null, 0.10);
  }
  // Dorsal back glacier crystal ridge
  b.add(new THREE.ConeGeometry(0.46, 1.48, 5), iceMain, [0, 4.30, -1.52], [-0.62, 0, 0], null, 0.08);
  b.add(new THREE.ConeGeometry(0.36, 1.12, 5), iceDeep, [0, 3.24, -1.68], [-0.88, 0.3, 0], null, 0.10);

  // 3. Thick woven Golem Scarf wrapped around neck + draped front tassels (+z)
  b.add(new THREE.CylinderGeometry(1.18, 1.34, 0.44, 14), scarfMain, [0, 4.72, 0.04]);
  b.add(new THREE.CylinderGeometry(1.22, 1.24, 0.11, 14), scarfTrim, [0, 4.90, 0.04]);
  b.add(new THREE.BoxGeometry(0.46, 1.36, 0.20), scarfMain, [0.60, 4.02, 1.62], [-0.14, 0.16, -0.10]);
  b.add(new THREE.BoxGeometry(0.48, 0.20, 0.21), scarfTrim, [0.66, 3.48, 1.70], [-0.14, 0.16, -0.10]);
  b.add(new THREE.BoxGeometry(0.36, 0.96, 0.18), scarfMain, [0.24, 4.22, 1.68], [-0.18, -0.10, 0.12]);
  b.add(new THREE.BoxGeometry(0.38, 0.16, 0.19), scarfTrim, [0.18, 3.84, 1.75], [-0.18, -0.10, 0.12]);

  // 4. Faceted stern-commanding giant snow head
  b.add(new THREE.IcosahedronGeometry(0.92, 1), snowHi, [0, 5.44, 0.06], [0, 0.15, 0], [1.04, 0.95, 1.0]);
  // Heavy furrowed angled snow brow ridge
  b.add(new THREE.BoxGeometry(0.66, 0.18, 0.30), snowMid, [-0.32, 5.70, 0.82], [0.12, 0.14, -0.22]);
  b.add(new THREE.BoxGeometry(0.66, 0.18, 0.30), snowMid, [0.32, 5.70, 0.82], [0.12, -0.14, 0.22]);
  // Glowing glacier-cyan crystal eyes
  b.add(new THREE.OctahedronGeometry(0.16, 0), iceHi, [-0.34, 5.50, 0.88], [0, 0, Math.PI / 4], [1.15, 0.85, 0.7], 0.02);
  b.add(new THREE.OctahedronGeometry(0.16, 0), iceHi, [0.34, 5.50, 0.88], [0, 0, Math.PI / 4], [1.15, 0.85, 0.7], 0.02);
  // Icy-carrot faceted nose spire
  b.add(new THREE.ConeGeometry(0.14, 0.62, 5), 0xe87b35, [0, 5.34, 1.12], [Math.PI * 0.48, 0, 0]);
  // Charcoal stone boss grin
  for (const [mx, my, mz] of [[-0.36, 5.12, 0.82], [-0.18, 5.04, 0.88], [0, 5.01, 0.91], [0.18, 5.04, 0.88], [0.36, 5.12, 0.82]]) {
    b.add(new THREE.BoxGeometry(0.12, 0.12, 0.12), coal, [mx, my, mz], [0.1, 0.2, 0]);
  }

  // 5. Towering 5-spire Frost Crown perched atop head (y = 5.96 .. 6.82 m, ~3.9x player height)
  b.add(new THREE.CylinderGeometry(0.76, 0.72, 0.24, 12), 0xdde8f5, [0, 6.08, 0.06]);
  const spires = [
    { a: 0, h: 0.74, r: 0.18, hex: iceHi },
    { a: 0.65, h: 0.58, r: 0.15, hex: iceMain },
    { a: -0.65, h: 0.58, r: 0.15, hex: iceMain },
    { a: 1.4, h: 0.48, r: 0.14, hex: iceDeep },
    { a: -1.4, h: 0.48, r: 0.14, hex: iceDeep },
  ];
  for (const sp of spires) {
    const sx = Math.sin(sp.a) * 0.68;
    const sz = Math.cos(sp.a) * 0.68 + 0.06;
    b.add(new THREE.ConeGeometry(sp.r, sp.h, 5), sp.hex, [sx, 6.14 + sp.h * 0.46, sz], [Math.cos(sp.a) * 0.12, 0, -Math.sin(sp.a) * 0.12], null, 0.04);
  }

  return b.build();
}

/**
 * Articulated colossal boulder arm pivoted at shoulder origin (0, 0, 0), hanging outward & bent forward (+z):
 * distinct shoulder deltoid cap, outward-angled upper arm, crystal-spurred elbow joint, forward-angled forearm
 * with cobalt-ice bracer, blocky faceted fist + 3 curled knuckles + opposable thumb + ice knuckle spikes.
 * 1 draw call per arm.
 */
export function buildGolemArmGeometry(side = 1) {
  const b = new FacetedBuilder();
  const snowHi = 0xf2f8ff;
  const snowMid = 0xdbeaf7;
  const snowShadow = 0xc2d8ee;
  const iceMain = 0x76d6f5;
  const iceHi = 0xdff8ff;
  const iceDeep = 0x2a7ab8;
  const bracer = 0x2f6aa3;

  // Shoulder deltoid cap + dark ice shoulder cuff
  b.add(new THREE.DodecahedronGeometry(0.56, 0), snowMid, [side * 0.08, 0.02, 0], [0, 0.25, 0], [1.06, 0.94, 0.98]);
  b.add(new THREE.CylinderGeometry(0.46, 0.42, 0.22, 8), iceDeep, [side * 0.24, -0.26, -0.02], [0.06, 0, side * 0.48], null, 0.08);

  // Tapered upper arm (humerus) angled outward from shoulder to elbow (clear silhouette gap from torso)
  b.add(new THREE.CylinderGeometry(0.40, 0.34, 1.34, 8), snowHi, [side * 0.46, -0.68, -0.06], [0.08, 0, side * 0.46]);

  // Sculpted elbow joint + jutting glacier-ice elbow crystal
  b.add(new THREE.IcosahedronGeometry(0.44, 0), snowShadow, [side * 0.78, -1.26, -0.14], [0, 0.4, 0], [1.05, 0.96, 1.05]);
  b.add(new THREE.ConeGeometry(0.22, 0.68, 5), iceMain, [side * 0.98, -1.24, -0.36], [-0.85, 0, -side * 0.55], null, 0.06);

  // Bent forearm angling powerfully forward (+z) toward players, widening into a cobalt-ice gauntlet bracer
  b.add(new THREE.CylinderGeometry(0.36, 0.50, 1.46, 8), snowHi, [side * 0.88, -1.88, 0.34], [-0.68, 0, side * 0.10]);
  b.add(new THREE.CylinderGeometry(0.47, 0.54, 0.34, 8), bracer, [side * 0.92, -2.20, 0.60], [-0.68, 0, side * 0.10], null, 0.08);
  b.add(new THREE.CylinderGeometry(0.53, 0.55, 0.10, 8), iceHi, [side * 0.93, -2.34, 0.71], [-0.68, 0, side * 0.10], null, 0.04);

  // Massive blocky faceted fist (palm + 3 distinct fingers + opposable thumb + glacier knuckle spikes)
  b.add(new THREE.BoxGeometry(0.74, 0.64, 0.80), snowHi, [side * 0.94, -2.56, 0.96], [-0.36, -side * 0.16, 0]);
  for (const fx of [-0.24, 0, 0.24]) {
    b.add(new THREE.BoxGeometry(0.20, 0.38, 0.32), snowMid, [side * 0.94 + fx, -2.72, 1.32], [-0.15, -side * 0.12, 0]);
  }
  // Opposable inward thumb + ice claw
  b.add(new THREE.BoxGeometry(0.26, 0.42, 0.34), snowHi, [side * 0.50, -2.44, 1.08], [-0.28, side * 0.42, side * 0.54]);
  b.add(new THREE.ConeGeometry(0.10, 0.36, 4), iceHi, [side * 0.40, -2.52, 1.28], [Math.PI * 0.42, 0, side * 0.35], null, 0.04);
  // Glacier-ice knuckle spikes across fist front
  b.add(new THREE.ConeGeometry(0.14, 0.52, 4), iceMain, [side * 1.16, -2.62, 1.46], [Math.PI * 0.42, 0, -side * 0.22], null, 0.06);
  b.add(new THREE.ConeGeometry(0.13, 0.48, 4), iceHi, [side * 0.92, -2.60, 1.50], [Math.PI * 0.45, 0, 0], null, 0.04);
  b.add(new THREE.ConeGeometry(0.12, 0.44, 4), iceMain, [side * 0.70, -2.62, 1.46], [Math.PI * 0.44, 0, side * 0.16], null, 0.05);

  return b.build();
}

export function createGolemModel(ctx) {
  const group = new THREE.Group();
  group.name = 'golem:root';
  group.visible = false;

  const golemGroup = new THREE.Group();
  golemGroup.name = 'golem:actor';
  group.add(golemGroup);

  const bodyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.08,
    emissive: new THREE.Color(0x1f6ea8),
    emissiveIntensity: 0.06,
  });

  // 1. Main body mesh (1 draw call)
  const bodyGeo = buildGolemBodyGeometry();
  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.name = 'golem:body';
  bodyMesh.castShadow = false;
  bodyMesh.receiveShadow = true;
  golemGroup.add(bodyMesh);

  // 2 & 3. Articulated left & right boulder arms (2 draw calls; pivoted wide at shoulders for clear arm silhouette)
  const leftArmGeo = buildGolemArmGeometry(-1);
  const leftArm = new THREE.Mesh(leftArmGeo, bodyMat);
  leftArm.name = 'golem:arm-left';
  leftArm.position.set(-2.18, 4.24, 0.08);
  leftArm.castShadow = false;
  leftArm.receiveShadow = true;
  golemGroup.add(leftArm);

  const rightArmGeo = buildGolemArmGeometry(1);
  const rightArm = new THREE.Mesh(rightArmGeo, bodyMat);
  rightArm.name = 'golem:arm-right';
  rightArm.position.set(2.18, 4.24, 0.08);
  rightArm.castShadow = false;
  rightArm.receiveShadow = true;
  golemGroup.add(rightArm);

  // 4. Shockwave ground ring (1 draw call, visible only during telegraph/impact)
  const ringGeo = new THREE.RingGeometry(0.72, 1.0, 48);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x70e4ff,
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const waveRing = new THREE.Mesh(ringGeo, ringMat);
  waveRing.name = 'golem:wave-ring';
  waveRing.visible = false;
  waveRing.castShadow = false;
  waveRing.receiveShadow = false;
  group.add(waveRing);

  // 5. Instanced snow & ice particle pool (1 draw call for all 96 shards; zero per-frame allocations)
  const shardGeo = new THREE.OctahedronGeometry(0.24, 0);
  const shardMat = new THREE.MeshStandardMaterial({
    color: 0xdff6ff,
    emissive: 0x4db8e8,
    emissiveIntensity: 0.22,
    roughness: 0.55,
    metalness: 0.08,
  });
  const particles = new THREE.InstancedMesh(shardGeo, shardMat, PARTICLE_POOL);
  particles.name = 'golem:particles';
  particles.castShadow = false;
  particles.receiveShadow = false;
  particles.frustumCulled = false;
  particles.count = 0;
  group.add(particles);

  const shards = Array.from({ length: PARTICLE_POOL }, () => ({
    alive: false,
    x: 0, y: 0, z: 0,
    vx: 0, vy: 0, vz: 0,
    rx: 0, ry: 0, vr: 0,
    scale: 1,
    age: 0,
    dur: 1,
  }));
  let nextShard = 0;

  const _m = new THREE.Matrix4();
  const _p = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _s = new THREE.Vector3();
  const _tint = new THREE.Color();
  const _white = new THREE.Color(0xffffff);
  const _hitColor = new THREE.Color(0x88ecff);
  const _baseEmissive = new THREE.Color(0x1f6ea8);

  const spot = { x: 137.43, y: 18.55, z: 495.51, rotY: 0.2055 };
  let phase = 'idle';
  let hpFrac = 1;
  let animT = 0;
  let landingT = -1;     // >= 0 during 1.15 s landing drop
  let flinchT = 0;       // hit flash & wobble timer
  let flinchX = 0;
  let flinchZ = 0;
  let waveMode = null;   // 'telegraph' | 'impact' | null
  let waveAge = 0;
  let waveDur = 2.2;
  let waveRadius = GOLEM_WAVE_RADIUS;
  let shatterT = -1;     // >= 0 during defeat shatter collapse

  function spawnBurst(cx, cy, cz, count, speed = 6.5, lift = 6.2, scaleMin = 0.75, scaleMax = 1.7, spread = 2.1) {
    for (let i = 0; i < count; i++) {
      const sh = shards[nextShard];
      nextShard = (nextShard + 1) % PARTICLE_POOL;
      const a = Math.random() * Math.PI * 2;
      const sp = speed * (0.4 + Math.random() * 0.85);
      sh.alive = true;
      sh.x = cx + (Math.random() - 0.5) * spread;
      sh.y = cy + Math.random() * 1.1;
      sh.z = cz + (Math.random() - 0.5) * spread;
      sh.vx = Math.cos(a) * sp;
      sh.vy = lift * (0.45 + Math.random() * 0.8);
      sh.vz = Math.sin(a) * sp;
      sh.rx = Math.random() * 6.28;
      sh.ry = Math.random() * 6.28;
      sh.vr = (Math.random() - 0.5) * 8;
      sh.scale = scaleMin + Math.random() * (scaleMax - scaleMin);
      sh.age = 0;
      sh.dur = 0.65 + Math.random() * 0.75;
    }
  }

  function setSpot(x, y, z, rotY = spot.rotY) {
    spot.x = x;
    spot.y = y;
    spot.z = z;
    if (Number.isFinite(rotY)) spot.rotY = rotY;
    group.position.set(spot.x, spot.y, spot.z);
    golemGroup.rotation.y = spot.rotY;
  }

  function setPhase(nextPhase, opts = {}) {
    const prev = phase;
    phase = nextPhase;
    if (opts.pos) {
      const gy = typeof ctx?.heightAt === 'function' ? ctx.heightAt(opts.pos.x, opts.pos.z) : opts.pos.y;
      setSpot(opts.pos.x, Number.isFinite(gy) ? gy : opts.pos.y, opts.pos.z, opts.rotY);
    }
    if (Number.isFinite(opts.hpFrac)) hpFrac = Math.max(0, Math.min(1, opts.hpFrac));

    if (phase === 'active') {
      group.visible = true;
      golemGroup.visible = true;
      shatterT = -1;
      if (prev !== 'active') {
        landingT = opts.skipLanding ? -1 : 0;
        if (landingT < 0) {
          golemGroup.position.set(0, 0, 0);
          golemGroup.scale.set(1, 1, 1);
        } else {
          spawnBurst(0, 3.4, 0, 36, 8.8, 7.0, 0.85, 1.85, 3.2);
        }
      }
    } else if (phase === 'defeated') {
      group.visible = true;
      if (prev !== 'defeated') {
        shatterT = 0;
        waveMode = null;
        waveRing.visible = false;
        spawnBurst(0, 3.6, 0, 72, 11.5, 9.5, 1.0, 2.4, 3.6);
      }
    } else if (phase === 'escaped') {
      group.visible = true;
      if (prev !== 'escaped') {
        shatterT = 0;
        waveMode = null;
        waveRing.visible = false;
        spawnBurst(0, 3.0, 0, 36, 5.2, 5.2, 0.85, 1.65, 3.0);
      }
    } else {
      // idle or warning: hide actor until it lands
      golemGroup.visible = false;
      waveMode = null;
      waveRing.visible = false;
      shatterT = -1;
      landingT = -1;
      // keep group visible only while lingering particles finish
      if (particles.count === 0) group.visible = false;
    }
  }

  function triggerHit(impactPos = null, crit = false) {
    flinchT = crit ? 0.34 : 0.22;
    const lx = impactPos ? impactPos[0] - spot.x : 0;
    const ly = impactPos ? Math.max(0.6, Math.min(GOLEM_HEIGHT - 0.1, impactPos[1] - spot.y)) : 3.5;
    const lz = impactPos ? impactPos[2] - spot.z : 0;
    const mag = Math.hypot(lx, lz) || 1;
    flinchX = -lx / mag;
    flinchZ = -lz / mag;
    spawnBurst(lx, ly, lz, crit ? 24 : 14, crit ? 6.8 : 4.6, crit ? 5.6 : 3.8, 0.65, crit ? 1.6 : 1.15, 1.6);
  }

  function triggerWave(mode, radius = GOLEM_WAVE_RADIUS, durS = 2.2) {
    waveMode = mode;
    waveAge = 0;
    waveRadius = Number.isFinite(radius) && radius > 1 ? radius : GOLEM_WAVE_RADIUS;
    waveDur = Math.max(0.3, Number(durS) || 2.2);
    waveRing.visible = true;
    waveRing.position.set(0, 0.14, 0);
    if (mode === 'impact') {
      // Shockwave bursts out around the giant's slammed fists & frost-ice perimeter
      spawnBurst(0, 0.85, 0, 48, waveRadius * 1.18, 4.8, 0.9, 1.85, 4.4);
    }
  }

  function update(dt, sceneTint = null, nightFactor = 0) {
    const step = Math.min(0.05, Math.max(0, Number(dt) || 0));
    animT += step;

    // Harmonize snow + ice crystal shading with Reno day/night lighting
    if (sceneTint) {
      _tint.copy(_white).lerp(sceneTint, 0.22);
      bodyMat.color.copy(_tint);
    }
    const lowHpBoost = hpFrac < 0.25 ? 0.22 : hpFrac < 0.6 ? 0.10 : 0.0;
    const hitBoost = flinchT > 0 ? Math.min(1, flinchT * 4) * 0.45 : 0;
    const nightBoost = Math.max(0, Math.min(1, Number(nightFactor) || 0)) * 0.24;
    bodyMat.emissive.copy(_baseEmissive).lerp(_hitColor, hitBoost);
    bodyMat.emissiveIntensity = 0.08 + nightBoost + lowHpBoost + hitBoost;

    if (flinchT > 0) flinchT = Math.max(0, flinchT - step);

    // Actor transforms
    if (golemGroup.visible) {
      let py = 0;
      let sx = 1, sy = 1, sz = 1;
      let rx = 0, rz = 0;
      let armPitchL = Math.sin(animT * 2.1) * 0.16;
      let armPitchR = -Math.sin(animT * 2.1) * 0.16;

      if (landingT >= 0) {
        landingT += step;
        const dropDur = 0.72;
        const squashDur = 0.45;
        if (landingT < dropDur) {
          const u = landingT / dropDur;
          py = 24 * (1 - u * u);
          sy = 1 + 0.16 * u;
          sx = sz = 1 - 0.08 * u;
          armPitchL = armPitchR = -1.9;
        } else if (landingT < dropDur + squashDur) {
          const u = (landingT - dropDur) / squashDur;
          if (landingT - step < dropDur) {
            spawnBurst(0, 0.75, 0, 48, 9.6, 5.6, 0.95, 2.0, 4.4);
            waveMode = 'impact';
            waveAge = 0;
            waveDur = 0.75;
            waveRadius = GOLEM_WAVE_RADIUS * 0.95;
            waveRing.position.set(0, 0.14, 0);
            waveRing.visible = true;
          }
          const bounce = Math.sin(u * Math.PI);
          sy = 1 - 0.22 * bounce;
          sx = sz = 1 + 0.16 * bounce;
        } else {
          landingT = -1;
        }
      } else if (shatterT >= 0) {
        shatterT += step;
        const u = Math.min(1, shatterT / 0.85);
        sy = Math.max(0.05, 1 - u * 0.95);
        sx = sz = 1 + u * 0.35;
        py = -0.15 * u;
        if (u >= 1) golemGroup.visible = false;
      } else {
        // Alive breathing & subtle menace sway
        const breath = Math.sin(animT * 2.2);
        sy = 1 + breath * 0.024;
        sx = sz = 1 - breath * 0.012;
        if (flinchT > 0) {
          const k = Math.sin((flinchT / 0.34) * Math.PI) * 0.12;
          rx = flinchZ * k;
          rz = -flinchX * k;
        }
        if (waveMode === 'telegraph') {
          const u = Math.min(1, waveAge / waveDur);
          // Raise both massive arms high overhead and crouch slightly before slam
          armPitchL = armPitchR = -2.25 * Math.sin(u * Math.PI * 0.5);
          sy *= 1 + 0.08 * u;
          py = 0.32 * u;
        } else if (waveMode === 'impact') {
          const u = Math.min(1, waveAge / 0.55);
          // Slam fists down into the Quad lawn
          armPitchL = armPitchR = -2.25 * (1 - u) + 0.55 * Math.sin(u * Math.PI);
          sy *= 1 - 0.16 * Math.sin(u * Math.PI);
        }
      }

      golemGroup.position.set(0, py, 0);
      golemGroup.scale.set(sx, sy, sz);
      golemGroup.rotation.set(rx, spot.rotY, rz);
      leftArm.rotation.set(armPitchL, 0, -0.06 - Math.max(0, -armPitchL) * 0.07);
      rightArm.rotation.set(armPitchR, 0, 0.06 + Math.max(0, -armPitchR) * 0.07);
    }

    // Shockwave ground ring animation (originates outside the scaled frost-ice base rim)
    if (waveMode) {
      waveAge += step;
      const startR = Math.min(waveRadius * 0.65, Math.max(GOLEM_BODY_RADIUS + 0.65, waveRadius * 0.34));
      if (waveMode === 'telegraph') {
        const u = Math.min(1, waveAge / waveDur);
        const r = startR + (waveRadius - startR) * u;
        waveRing.scale.set(r, 1, r);
        ringMat.color.setHex(u > 0.78 ? 0xb5f4ff : 0x52d6ff);
        ringMat.opacity = 0.28 + 0.44 * u + 0.12 * Math.sin(animT * 18);
        if (waveAge > waveDur + 0.6) { waveMode = null; waveRing.visible = false; }
      } else if (waveMode === 'impact') {
        const u = Math.min(1, waveAge / Math.max(0.45, waveDur));
        const r = startR + (waveRadius * 1.15 - startR) * u;
        waveRing.scale.set(r, 1, r);
        ringMat.color.setHex(0xeafcff);
        ringMat.opacity = Math.max(0, (1 - u) * 0.84);
        if (u >= 1) { waveMode = null; waveRing.visible = false; }
      }
    }

    // Update instanced snow/ice shards
    let activeCount = 0;
    for (let i = 0; i < PARTICLE_POOL; i++) {
      const sh = shards[i];
      if (!sh.alive) continue;
      sh.age += step;
      if (sh.age >= sh.dur) { sh.alive = false; continue; }
      sh.vy -= 14.5 * step;
      sh.x += sh.vx * step;
      sh.y += sh.vy * step;
      sh.z += sh.vz * step;
      if (sh.y < 0.08) { sh.y = 0.08; sh.vy *= -0.25; sh.vx *= 0.65; sh.vz *= 0.65; }
      sh.rx += sh.vr * step;
      sh.ry += sh.vr * 0.7 * step;
      const fade = Math.max(0.01, 1 - sh.age / sh.dur);
      const sc = sh.scale * fade;
      _p.set(sh.x, sh.y, sh.z);
      _e.set(sh.rx, sh.ry, 0);
      _q.setFromEuler(_e);
      _s.set(sc, sc, sc);
      _m.compose(_p, _q, _s);
      particles.setMatrixAt(activeCount++, _m);
    }
    particles.count = activeCount;
    if (activeCount > 0) particles.instanceMatrix.needsUpdate = true;
    else if (!golemGroup.visible && !waveRing.visible) group.visible = false;
  }

  function stats() {
    const meshes = [bodyMesh, leftArm, rightArm, waveRing, particles];
    const tris = (g) => (g.index ? Math.floor(g.index.count / 3) : Math.floor(g.getAttribute('position').count / 3));
    return {
      drawCalls: meshes.length,
      shadowCasters: meshes.filter((m) => m.castShadow).length,
      bodyTriangles: tris(bodyGeo),
      armTriangles: tris(leftArmGeo) + tris(rightArmGeo),
      particlePool: PARTICLE_POOL,
    };
  }

  if (ctx?.scene) ctx.scene.add(group);
  setSpot(spot.x, spot.y, spot.z, spot.rotY);

  return {
    group,
    bodyMesh,
    leftArm,
    rightArm,
    waveRing,
    particles,
    setSpot,
    setPhase,
    triggerHit,
    triggerWave,
    update,
    stats,
    dispose() {
      ctx?.scene?.remove?.(group);
      bodyGeo.dispose();
      leftArmGeo.dispose();
      rightArmGeo.dispose();
      ringGeo.dispose();
      shardGeo.dispose();
      bodyMat.dispose();
      ringMat.dispose();
      shardMat.dispose();
      particles.dispose?.();
    },
  };
}
