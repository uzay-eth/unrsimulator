// The Quad Snow Arena: two low hand-packed snow forts and three cheerful wobbling snowman targets.
// Placed on the open central Quad lawn strictly clear of all hunt finds (> 14 m clearance).
// Adds ZERO world colliders so player controller movement & hunt checks stay 100% untouched.
// Draw-call budget: 2 draw calls total (1 merged snow-fort mesh + 1 instanced snowman target mesh).

// Coordinates verified clear of docs/hunt/spots-default-seed.txt and Quad walkways/benches:
// Spawn is at The Quad (139.88, 507.26) facing south (+z).
const FORT_SPECS = [
  { id: 'fort-south', x: 145.0, z: 521.5, yaw: Math.PI + 0.18 },
  { id: 'fort-west',  x: 134.5, z: 518.5, yaw: -0.62 },
];

const SNOWMAN_SPECS = [
  { id: 'snowman-near', x: 137.2, z: 517.8, yaw: Math.PI - 0.25, label: 'Lawn Snowman' },
  { id: 'snowman-fort', x: 145.6, z: 523.4, yaw: Math.PI + 0.20, label: 'Fort Guard Snowman' },
  { id: 'snowman-far',  x: 142.8, z: 529.8, yaw: Math.PI + 0.08, label: 'Long-Shot Snowman' },
];

// Minimal vertex-colored Geometry builder (keeps snow forts & snowmen in 1 draw call each)
class ColorGeoBuilder {
  constructor(THREE) {
    this.THREE = THREE;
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

  add(geo, hex, pos, rot = null, scl = null) {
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
      const shade = 0.90 + 0.12 * (this._n.y * 0.5 + 0.5);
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
    const THREE = this.THREE;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

function buildFortsGeometry(THREE, heightAt) {
  const b = new ColorGeoBuilder(THREE);
  const snowHi = 0xf4f8fc;
  const snowMid = 0xe3edf7;
  const snowBase = 0xd3e1ee;
  const wood = 0x7c5838;
  const pennant = 0x3b86d6;
  const blockColliders = [];

  for (const spec of FORT_SPECS) {
    const cy = heightAt(spec.x, spec.z);
    const cosY = Math.cos(spec.yaw), sinY = Math.sin(spec.yaw);
    const toWorld = (lx, lz) => [
      spec.x + lx * cosY + lz * sinY,
      spec.z - lx * sinY + lz * cosY,
    ];

    // Curved arc of stacked snow blocks (5 lower blocks + 4 upper crenellation blocks)
    const lowerCount = 5;
    for (let i = 0; i < lowerCount; i++) {
      const u = (i / (lowerCount - 1)) * 2 - 1; // -1..1
      const lx = u * 1.45;
      const lz = -u * u * 0.52;
      const [wx, wz] = toWorld(lx, lz);
      const gy = heightAt(wx, wz);
      const ang = spec.yaw + u * 0.42;
      const tint = (i & 1) ? snowMid : snowHi;
      b.add(new THREE.BoxGeometry(0.76, 0.46, 0.48), tint, [wx, gy + 0.21, wz], [0, ang, 0]);
      // Soft snowdrift mound skirt around base
      b.add(new THREE.SphereGeometry(0.46, 7, 5), snowBase, [wx, gy + 0.04, wz], null, [1.2, 0.42, 0.95]);
      blockColliders.push({ x: wx, y: gy + 0.48, z: wz, r: 0.62, halfH: 0.56 });
    }

    // Second row of staggered snow blocks
    for (let i = 0; i < 4; i++) {
      const u = ((i + 0.5) / 4) * 2 - 1;
      const lx = u * 1.38;
      const lz = -u * u * 0.50;
      const [wx, wz] = toWorld(lx, lz);
      const gy = heightAt(wx, wz);
      const ang = spec.yaw + u * 0.40;
      const h = (i === 1 || i === 2) ? 0.36 : 0.44;
      b.add(new THREE.BoxGeometry(0.70, h, 0.42), snowHi, [wx, gy + 0.44 + h * 0.5, wz], [0, ang, 0]);
    }

    // Small snowball ammo pile tucked inside the fort + wooden winter pennant stake
    const [px, pz] = toWorld(0.6, 0.55);
    const py = heightAt(px, pz);
    for (const [dx, dy, dz] of [[0, 0.11, 0], [0.22, 0.11, 0.05], [-0.18, 0.11, 0.12], [0.02, 0.28, 0.06]]) {
      b.add(new THREE.IcosahedronGeometry(0.12, 1), snowHi, [px + dx, py + dy, pz + dz]);
    }

    const [fx, fz] = toWorld(-1.68, -0.35);
    const fy = heightAt(fx, fz);
    b.add(new THREE.CylinderGeometry(0.032, 0.038, 1.35, 6), wood, [fx, fy + 0.65, fz]);
    b.add(new THREE.BoxGeometry(0.46, 0.22, 0.03), pennant, [fx + cosY * 0.24, fy + 1.16, fz - sinY * 0.24], [0, spec.yaw, 0]);
    void cy;
  }

  return { geo: b.build(), colliders: blockColliders };
}

function buildSnowmanGeometry(THREE) {
  const b = new ColorGeoBuilder(THREE);
  const snow = 0xf4f8fc;
  const snowShade = 0xe1ecf6;
  const coal = 0x202630;
  const carrot = 0xe8732a;
  const scarf = 0xc9423a;
  const hat = 0x2a4f7a;
  const hatBand = 0xe8eef5;
  const twig = 0x6b4b32;
  const bullOuter = 0xd8443c;
  const bullInner = 0xfafcff;

  // Stacked 3-tier snowman (feet at y = 0, facing -z)
  b.add(new THREE.IcosahedronGeometry(0.42, 1), snowShade, [0, 0.36, 0], null, [1.05, 0.88, 1.05]);
  b.add(new THREE.IcosahedronGeometry(0.32, 1), snow, [0, 0.88, 0], null, [1.0, 0.94, 1.0]);
  b.add(new THREE.IcosahedronGeometry(0.22, 1), snow, [0, 1.34, 0]);

  // Cozy knit scarf + trailing tail
  b.add(new THREE.CylinderGeometry(0.23, 0.25, 0.11, 10), scarf, [0, 1.14, 0]);
  b.add(new THREE.BoxGeometry(0.10, 0.34, 0.06), scarf, [0.16, 0.96, -0.22], [0.15, 0.1, -0.18]);

  // Winter pom-pom beanie
  b.add(new THREE.SphereGeometry(0.225, 10, 7), hat, [0, 1.44, 0.01], null, [1.0, 0.85, 1.0]);
  b.add(new THREE.CylinderGeometry(0.235, 0.24, 0.08, 10), hatBand, [0, 1.42, 0.01]);
  b.add(new THREE.IcosahedronGeometry(0.065, 0), hatBand, [0, 1.65, 0.02]);

  // Carrot nose & coal eyes facing -z
  b.add(new THREE.ConeGeometry(0.036, 0.18, 6), carrot, [0, 1.34, -0.27], [-Math.PI * 0.5, 0, 0]);
  b.add(new THREE.BoxGeometry(0.038, 0.038, 0.038), coal, [-0.075, 1.39, -0.20]);
  b.add(new THREE.BoxGeometry(0.038, 0.038, 0.038), coal, [0.075, 1.39, -0.20]);

  // Twig arms raised playfully
  b.add(new THREE.CylinderGeometry(0.022, 0.028, 0.56, 5), twig, [-0.46, 0.98, 0], [0, 0, 1.08]);
  b.add(new THREE.CylinderGeometry(0.022, 0.028, 0.56, 5), twig, [0.46, 0.98, 0], [0, 0, -1.08]);

  // Bullseye target rings on chest (front -z and back +z so visible from both sides of the Quad!)
  for (const side of [-1, 1]) {
    const z0 = side * 0.31;
    b.add(new THREE.CylinderGeometry(0.18, 0.18, 0.03, 12), bullOuter, [0, 0.88, z0], [Math.PI * 0.5, 0, 0]);
    b.add(new THREE.CylinderGeometry(0.115, 0.115, 0.04, 12), bullInner, [0, 0.88, z0 + side * 0.008], [Math.PI * 0.5, 0, 0]);
    b.add(new THREE.CylinderGeometry(0.055, 0.055, 0.05, 10), bullOuter, [0, 0.88, z0 + side * 0.014], [Math.PI * 0.5, 0, 0]);
  }

  return b.build();
}

export function createQuadArena(ctx) {
  const THREE = ctx.THREE;
  const heightAt = ctx.heightAt;
  const group = new THREE.Group();
  group.name = 'snow:quad-arena';

  const snowMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.02,
  });

  // 1. Merged snow forts (1 draw call)
  const forts = buildFortsGeometry(THREE, heightAt);
  const fortMesh = new THREE.Mesh(forts.geo, snowMat);
  fortMesh.name = 'snow:quad-forts';
  fortMesh.castShadow = ctx.quality === 'high';
  fortMesh.receiveShadow = true;
  group.add(fortMesh);

  // 2. Instanced wobbling snowman targets (1 draw call for all 3 targets)
  const smGeo = buildSnowmanGeometry(THREE);
  const smMesh = new THREE.InstancedMesh(smGeo, snowMat, SNOWMAN_SPECS.length);
  smMesh.name = 'snow:quad-snowmen';
  smMesh.castShadow = ctx.quality === 'high';
  smMesh.receiveShadow = true;
  group.add(smMesh);

  const targets = SNOWMAN_SPECS.map((spec, idx) => ({
    idx,
    id: spec.id,
    label: spec.label,
    x: spec.x,
    y: heightAt(spec.x, spec.z),
    z: spec.z,
    yaw: spec.yaw,
    radius: 0.58,
    height: 1.65,
    wobbleX: 0,
    wobbleZ: 0,
    velX: 0,
    velZ: 0,
    hits: 0,
  }));

  const _m = new THREE.Matrix4();
  const _p = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler(0, 0, 0, 'YXZ');
  const _s = new THREE.Vector3(1, 1, 1);
  const _tint = new THREE.Color();
  const _baseWhite = new THREE.Color(0xffffff);

  function syncMatrices() {
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      _p.set(t.x, t.y, t.z);
      _e.set(t.wobbleX, t.yaw, t.wobbleZ);
      _q.setFromEuler(_e);
      _m.compose(_p, _q, _s);
      smMesh.setMatrixAt(i, _m);
    }
    smMesh.instanceMatrix.needsUpdate = true;
  }
  syncMatrices();

  const onQuality = (e) => {
    const high = (e?.detail?.quality || ctx.quality) === 'high';
    fortMesh.castShadow = high;
    smMesh.castShadow = high;
  };
  ctx.events?.addEventListener?.('quality', onQuality);
  ctx.scene.add(group);

  function hitTarget(target, velX, velZ) {
    target.hits++;
    const mag = Math.hypot(velX, velZ) || 1;
    // Kick snowman backward along the snowball's travel direction
    const cosY = Math.cos(-target.yaw), sinY = Math.sin(-target.yaw);
    const lx = (velX / mag) * cosY - (velZ / mag) * sinY;
    const lz = (velX / mag) * sinY + (velZ / mag) * cosY;
    target.velX += lz * 4.8;
    target.velZ -= lx * 4.8;
  }

  function update(dt, sceneTint, nightFactor) {
    // Harmonize snow tone with scene lighting (works in both classic and ?skin=realm, day & night)
    if (sceneTint) {
      _tint.copy(_baseWhite).lerp(sceneTint, 0.22);
      snowMat.color.copy(_tint);
      if (nightFactor > 0.01) {
        snowMat.emissive.copy(sceneTint);
        snowMat.emissiveIntensity = nightFactor * 0.16;
      } else {
        snowMat.emissiveIntensity = 0;
      }
    }

    let moved = false;
    const kSpring = 38.0;
    const damp = Math.exp(-dt * 5.2);
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      if (Math.abs(t.wobbleX) > 1e-4 || Math.abs(t.wobbleZ) > 1e-4 || Math.abs(t.velX) > 1e-4 || Math.abs(t.velZ) > 1e-4) {
        t.velX += (-kSpring * t.wobbleX) * dt;
        t.velZ += (-kSpring * t.wobbleZ) * dt;
        t.velX *= damp;
        t.velZ *= damp;
        t.wobbleX = Math.max(-0.55, Math.min(0.55, t.wobbleX + t.velX * dt));
        t.wobbleZ = Math.max(-0.55, Math.min(0.55, t.wobbleZ + t.velZ * dt));
        moved = true;
      }
    }
    if (moved) syncMatrices();
  }

  function setVisible(on) {
    group.visible = !!on;
  }

  return {
    group,
    targets,
    fortColliders: forts.colliders,
    hitTarget,
    setVisible,
    update,
    dispose() {
      ctx.events?.removeEventListener?.('quality', onQuality);
      ctx.scene.remove(group);
      forts.geo.dispose();
      smGeo.dispose();
      snowMat.dispose();
    },
  };
}
