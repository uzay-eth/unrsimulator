// Ground snow drifts & gatherable snow piles across campus lawns and shaded building edges.
// Draw-call budget: 2 draw calls normally (1 active opaque ground-drift mesh + 1 instanced gatherable piles),
// plus 1 delicate in-reach-only frost hint (0 draw calls when hidden).
// Adds ZERO world colliders; conforms every drift & pile to ctx.heightAt / ctx.normalAt.

// Curated thin warm-month snow patches (crisp, uneven-edge snowbanks tucked in shady corners & near piles
// so warm chapters like First Year August stay mostly green while clearly offering real snow on the ground).
const THIN_DRIFTS = [
  // Great Basin Hall courtyard & First Year walk toward Mackay statue
  { x: -62.5, z: 360.8, rx: 1.6, rz: 1.1, h: 0.09, yaw: 0.45 },
  { x: -6.2,  z: 414.2, rx: 1.8, rz: 1.2, h: 0.10, yaw: -0.35 },
  { x: 70.4,  z: 416.8, rx: 1.9, rz: 1.3, h: 0.10, yaw: 0.28 },
  { x: 114.2, z: 446.5, rx: 1.8, rz: 1.2, h: 0.10, yaw: -0.42 },
  // Quad shaded edges & around snow forts
  { x: 134.5, z: 519.2, rx: 2.1, rz: 1.3, h: 0.11, yaw: -0.55 },
  { x: 149.2, z: 522.4, rx: 2.2, rz: 1.4, h: 0.11, yaw: 0.22 },
  { x: 156.8, z: 574.5, rx: 2.4, rz: 1.3, h: 0.12, yaw: 0.12 },
  { x: 129.0, z: 544.5, rx: 2.0, rz: 1.3, h: 0.10, yaw: -0.20 },
  { x: -153.5, z: 403.5, rx: 1.7, rz: 1.1, h: 0.09, yaw: 0.30 },
  { x: -46.2,  z: 559.5, rx: 1.7, rz: 1.2, h: 0.09, yaw: -0.25 },
];

// Additional full-winter wind-sculpted drifts (shown in Nov-Mar or live snow weather on top of THIN_DRIFTS)
const WINTER_EXTRA_DRIFTS = [
  // Quad lawn drifts
  { x: 138.8, z: 514.2, rx: 2.5, rz: 1.6, h: 0.12, yaw: 0.25 },
  { x: 143.6, z: 516.8, rx: 2.3, rz: 1.5, h: 0.11, yaw: -0.40 },
  { x: 151.8, z: 507.2, rx: 2.8, rz: 1.7, h: 0.13, yaw: 0.12 },
  { x: 128.5, z: 510.5, rx: 2.6, rz: 1.6, h: 0.12, yaw: -0.22 },
  { x: 156.2, z: 526.0, rx: 3.1, rz: 1.8, h: 0.14, yaw: 0.16 },
  { x: 124.2, z: 528.5, rx: 2.9, rz: 1.7, h: 0.13, yaw: -0.18 },
  // these two lay around the holiday tree; they moved to the lawn's south-east, clear of the market ring there
  { x: 168.0, z: 558.0, rx: 2.8, rz: 1.8, h: 0.13, yaw: 0.35 },
  { x: 163.0, z: 567.0, rx: 3.3, rz: 1.9, h: 0.14, yaw: 0.15 },
  { x: 130.5, z: 556.0, rx: 3.0, rz: 1.8, h: 0.13, yaw: -0.14 },
  { x: 143.0, z: 568.0, rx: 3.5, rz: 2.0, h: 0.15, yaw: 0.08 },
  // Shaded north wall of Morrill Hall & Quad north
  { x: 164.0, z: 575.0, rx: 3.2, rz: 1.6, h: 0.15, yaw: 0.18 },
  { x: 127.0, z: 472.0, rx: 3.1, rz: 1.8, h: 0.14, yaw: -0.20 },
  { x: 146.0, z: 468.0, rx: 3.0, rz: 1.8, h: 0.13, yaw: 0.22 },
  { x: 123.5, z: 446.5, rx: 3.3, rz: 1.9, h: 0.15, yaw: -0.15 },
  { x: 106.5, z: 488.0, rx: 2.8, rz: 1.6, h: 0.14, yaw: -0.12 },
  // Mackay Science, Manzanita Bowl, Hilliard, Knowledge Center, Student Union
  { x: 169.0, z: 515.0, rx: 2.7, rz: 1.6, h: 0.14, yaw: 0.15 },
  { x: 26.5,  z: 678.0, rx: 3.6, rz: 2.1, h: 0.15, yaw: 0.40 },
  { x: 78.0,  z: 249.0, rx: 3.4, rz: 2.0, h: 0.14, yaw: -0.30 },
  { x: 32.0,  z: -6.5,  rx: 3.1, rz: 1.7, h: 0.14, yaw: 0.08 },
  { x: 16.5,  z: -127.5, rx: 3.0, rz: 1.7, h: 0.14, yaw: -0.12 },
];

// Multi-harmonic uneven organic contour (creates wind-carved tongues, scallops, and broken coves — never an ellipse!)
function unevenContour(a, seed) {
  return (
    1.0 +
    0.24 * Math.sin(a * 2 + seed * 1.73) +
    0.16 * Math.cos(a * 3 - seed * 2.31) +
    0.11 * Math.sin(a * 5 + seed * 0.97) +
    0.065 * Math.cos(a * 7 - seed * 1.53) +
    0.035 * Math.sin(a * 11 + seed * 2.87)
  );
}

// Build 1 merged opaque terrain-conforming sculpted snowdrift mesh with defined, uneven snowbank edges
// (zero alpha-blurred translucent smears!).
function buildGroundDriftsGeo(THREE, heightAt, driftSpecs) {
  const pos = [];
  const col = [];
  const idx = [];
  let vCount = 0;

  const topCol = new THREE.Color(0xffffff);
  const midCol = new THREE.Color(0xf4f8fc);
  const lipCol = new THREE.Color(0xe6eef7);
  const cTmp = new THREE.Color();

  const segs = 36;
  // Crisp pillow profile: broad gentle snow top -> rounded bank lip -> buried grass skirt (-0.035 m)
  const rings = [
    { rf: 0.32, hf: 0.92, bury: 0 },
    { rf: 0.64, hf: 0.72, bury: 0 },
    { rf: 0.86, hf: 0.36, bury: 0 },
    { rf: 0.96, hf: 0.08, bury: 0 },
    { rf: 1.00, hf: 0.0,  bury: -0.04 },
  ];

  for (let di = 0; di < driftSpecs.length; di++) {
    const d = driftSpecs[di];
    const seed = di * 3.17 + 1.4;
    const cosY = Math.cos(d.yaw);
    const sinY = Math.sin(d.yaw);
    const base = vCount;

    // Slightly off-center wind-drifted peak
    const cy = heightAt(d.x, d.z) + d.h;
    pos.push(d.x, cy, d.z);
    col.push(topCol.r, topCol.g, topCol.b);
    vCount++;

    for (let ri = 0; ri < rings.length; ri++) {
      const { rf, hf, bury } = rings[ri];
      for (let si = 0; si < segs; si++) {
        const a = (si / segs) * Math.PI * 2;
        // Stronger unevenness near the outer edge so the grass boundary reads clearly broken & natural
        const edgeMix = 0.45 + 0.55 * rf;
        const wob = 1 + (unevenContour(a, seed) - 1) * edgeMix;
        const lx = Math.cos(a) * d.rx * rf * wob;
        const lz = Math.sin(a) * d.rz * rf * wob;
        const wx = d.x + lx * cosY - lz * sinY;
        const wz = d.z + lx * sinY + lz * cosY;

        // Subtle wind-carved surface ripples on top of the drift
        const ripple = hf > 0.1
          ? (Math.sin(wx * 1.9 + wz * 1.4) * 0.014 + Math.cos(wx * 3.1 - wz * 2.6) * 0.009) * hf
          : 0;
        const wy = heightAt(wx, wz) + d.h * hf + ripple + bury;
        pos.push(wx, wy, wz);

        const sparkle = 0.97 + 0.03 * Math.sin(wx * 4.3 + wz * 3.7);
        if (ri <= 1) cTmp.copy(topCol).lerp(midCol, ri * 0.45);
        else if (ri <= 2) cTmp.copy(midCol);
        else cTmp.copy(lipCol);
        col.push(
          Math.min(1, cTmp.r * sparkle),
          Math.min(1, cTmp.g * sparkle),
          Math.min(1, cTmp.b * sparkle),
        );
        vCount++;
      }
    }

    // Center fan (CCW looking from +Y)
    const r0 = base + 1;
    for (let si = 0; si < segs; si++) {
      const next = (si + 1) % segs;
      idx.push(base, r0 + next, r0 + si);
    }
    // Ring strips
    for (let ri = 0; ri < rings.length - 1; ri++) {
      const inner = base + 1 + ri * segs;
      const outer = base + 1 + (ri + 1) * segs;
      for (let si = 0; si < segs; si++) {
        const next = (si + 1) % segs;
        idx.push(inner + si, inner + next, outer + next);
        idx.push(inner + si, outer + next, outer + si);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

// Build 1 irregular sculpted gatherable snowbank geometry (origin at ground y=0, sits directly in the grass —
// NO flat base disc! Irregular wind-carved mound ~1.85 m across x ~0.66 m tall + broken-edge satellite snow clumps).
function buildGatherPileGeo(THREE) {
  const pos = [];
  const col = [];
  const idx = [];
  let vCount = 0;

  const topCol = new THREE.Color(0xffffff);
  const slopeCol = new THREE.Color(0xf4f8fc);
  const creaseCol = new THREE.Color(0xe5edf6);
  const cTmp = new THREE.Color();

  // Helper: irregular sculpted snowbank surface with buried skirt (y dives to -0.09 m at outer rim)
  function addIrregularMound(cx, cz, rx, rz, peakH, seed, segs = 40) {
    const base = vCount;
    const rings = [
      { rf: 0.18, hf: 0.95, bury: 0 },
      { rf: 0.38, hf: 0.82, bury: 0 },
      { rf: 0.58, hf: 0.60, bury: 0 },
      { rf: 0.76, hf: 0.35, bury: 0 },
      { rf: 0.90, hf: 0.13, bury: 0 },
      { rf: 0.97, hf: 0.02, bury: -0.01 },
      { rf: 1.02, hf: 0.0,  bury: -0.09 },
    ];

    // Slightly off-center crest for asymmetric wind-piled silhouette
    const crestX = cx + rx * 0.14;
    const crestZ = cz - rz * 0.08;
    pos.push(crestX, peakH, crestZ);
    col.push(topCol.r, topCol.g, topCol.b);
    vCount++;

    for (let ri = 0; ri < rings.length; ri++) {
      const { rf, hf, bury } = rings[ri];
      for (let si = 0; si < segs; si++) {
        const a = (si / segs) * Math.PI * 2;
        // Broken uneven outline increases toward perimeter so the grass edge is serrated & organic
        const wob = 1 + (unevenContour(a, seed) - 1) * (0.35 + 0.65 * rf);
        const shift = (1 - rf) * 0.14;
        const x = cx + rx * shift + Math.cos(a) * rx * rf * wob;
        const z = cz - rz * shift * 0.6 + Math.sin(a) * rz * rf * wob;

        // Asymmetric secondary shoulder lobe + wind-carved surface dimples
        const shoulder = Math.exp(-((x + rx * 0.42) ** 2 + (z - rz * 0.24) ** 2) / (0.42 * rx * rz)) * peakH * 0.34;
        const micro = hf > 0.06
          ? (Math.sin(x * 4.6 + z * 3.8 + seed) * 0.028 + Math.cos(x * 7.2 - z * 6.4) * 0.016) * Math.sqrt(hf)
          : 0;
        const y = peakH * hf + shoulder * (1 - rf * 0.5) + micro + bury;
        pos.push(x, y, z);

        const shade = Math.max(0, Math.min(1, y / Math.max(0.12, peakH)));
        cTmp.copy(creaseCol).lerp(slopeCol, Math.min(1, shade * 1.4)).lerp(topCol, Math.max(0, shade - 0.35) / 0.65);
        col.push(cTmp.r, cTmp.g, cTmp.b);
        vCount++;
      }
    }

    const r0 = base + 1;
    for (let si = 0; si < segs; si++) {
      const next = (si + 1) % segs;
      idx.push(base, r0 + next, r0 + si);
    }
    for (let ri = 0; ri < rings.length - 1; ri++) {
      const inner = base + 1 + ri * segs;
      const outer = base + 1 + (ri + 1) * segs;
      for (let si = 0; si < segs; si++) {
        const next = (si + 1) % segs;
        idx.push(inner + si, inner + next, outer + next);
        idx.push(inner + si, outer + next, outer + si);
      }
    }
  }

  // 1. Primary asymmetric wind-piled snowbank mound (~1.9 m x 1.6 m uneven footprint, ~0.64 m tall)
  addIrregularMound(0.0, 0.0, 0.96, 0.82, 0.64, 1.3, 44);
  // 2. Secondary packed shoulder bank merging organically on one flank
  addIrregularMound(0.54, 0.26, 0.56, 0.48, 0.36, 4.9, 28);
  addIrregularMound(-0.56, -0.22, 0.52, 0.44, 0.31, 8.2, 26);

  // 3. Broken-edge perimeter snow clumps/tufts sitting directly in the grass around the mound edge
  const clumps = [
    { x: 0.94,  z: -0.22, rx: 0.30, rz: 0.22, h: 0.14, seed: 11.4 },
    { x: -0.92, z: 0.28,  rx: 0.28, rz: 0.21, h: 0.13, seed: 14.7 },
    { x: 0.26,  z: 0.88,  rx: 0.34, rz: 0.24, h: 0.15, seed: 18.1 },
    { x: -0.34, z: -0.82, rx: 0.31, rz: 0.22, h: 0.14, seed: 22.6 },
    { x: 0.72,  z: 0.64,  rx: 0.24, rz: 0.19, h: 0.11, seed: 27.3 },
    { x: -0.74, z: -0.58, rx: 0.25, rz: 0.20, h: 0.12, seed: 31.8 },
    { x: -0.10, z: 0.96,  rx: 0.20, rz: 0.16, h: 0.09, seed: 36.2 },
  ];
  for (const cl of clumps) {
    addIrregularMound(cl.x, cl.z, cl.rx, cl.rz, cl.h, cl.seed, 16);
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  out.setIndex(idx);
  out.computeVertexNormals();
  out.computeBoundingSphere();
  return out;
}

// Build a subtle, delicate frosted-white dashed contour hint (shown ONLY when player is in reach AND can scoop!)
function buildSubtleReachHintGeo(THREE) {
  const pos = [];
  const idx = [];
  const dashes = 14;
  const rIn = 1.32;
  const rOut = 1.375; // hairline 5.5 cm frosted dash, never a thick arcade ring
  const span = (Math.PI * 2) / dashes;
  const duty = 0.42;
  let v = 0;

  for (let i = 0; i < dashes; i++) {
    const a0 = i * span;
    const a1 = a0 + span * duty;
    const steps = 3;
    const base = v;
    for (let s = 0; s <= steps; s++) {
      const a = a0 + ((a1 - a0) * s) / steps;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // Slight organic radius variation matching irregular mound outline
      const w = 1 + 0.06 * Math.sin(a * 3 + 0.4);
      pos.push(ca * rIn * w, 0, sa * rIn * w);
      pos.push(ca * rOut * w, 0, sa * rOut * w);
      v += 2;
    }
    for (let s = 0; s < steps; s++) {
      const p0 = base + s * 2;
      idx.push(p0, p0 + 2, p0 + 1);
      idx.push(p0 + 1, p0 + 2, p0 + 3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export function createSnowPilesVisual(ctx, pileStore) {
  const THREE = ctx.THREE;
  const heightAt = ctx.heightAt;
  const group = new THREE.Group();
  group.name = 'snow:ground-piles';

  // Crisp, bright sunlit snow material (opaque, depth-writing, zero slate-blue wash in open shade!)
  const snowMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.0,
    emissive: new THREE.Color(0xf0f5fb),
    emissiveIntensity: 0.20,
  });

  // 1. Opaque sculpted ground snow drifts (thin for warm months, full for winter — only 1 visible at a time = 1 draw call!)
  const thinDriftsGeo = buildGroundDriftsGeo(THREE, heightAt, THIN_DRIFTS);
  const fullDriftsGeo = buildGroundDriftsGeo(THREE, heightAt, [...THIN_DRIFTS, ...WINTER_EXTRA_DRIFTS]);

  const thinDriftsMesh = new THREE.Mesh(thinDriftsGeo, snowMat);
  thinDriftsMesh.name = 'snow:ground-drifts-thin';
  thinDriftsMesh.castShadow = false;
  thinDriftsMesh.receiveShadow = true;
  thinDriftsMesh.visible = false;
  group.add(thinDriftsMesh);

  const fullDriftsMesh = new THREE.Mesh(fullDriftsGeo, snowMat);
  fullDriftsMesh.name = 'snow:ground-drifts';
  fullDriftsMesh.castShadow = false;
  fullDriftsMesh.receiveShadow = true;
  fullDriftsMesh.visible = true;
  group.add(fullDriftsMesh);

  // 2. Instanced irregular gatherable snow piles sitting directly in the grass (1 draw call)
  const pileGeo = buildGatherPileGeo(THREE);
  const pileCount = pileStore.list.length;
  const pilesMesh = new THREE.InstancedMesh(pileGeo, snowMat, pileCount);
  pilesMesh.name = 'snow:gather-piles';
  pilesMesh.castShadow = ctx.quality === 'high';
  pilesMesh.receiveShadow = true;
  pilesMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(pilesMesh);

  // 3. Subtle frosted-white dashed reach hint (hidden except when within reach AND able to scoop!)
  const ringGeo = buildSubtleReachHintGeo(THREE);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xf4faff,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: THREE.DoubleSide,
  });
  const ringMesh = new THREE.Mesh(ringGeo, ringMat);
  ringMesh.name = 'snow:pile-ring';
  ringMesh.visible = false;
  ringMesh.renderOrder = 3;
  group.add(ringMesh);

  const pileYaws = pileStore.list.map((_, i) => ((i * 1.43) % (Math.PI * 2)));
  const pileYs = pileStore.list.map((p) => heightAt(p.x, p.z));
  const lastFills = new Float32Array(pileCount).fill(-1);

  const _m = new THREE.Matrix4();
  const _p = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _qSlope = new THREE.Quaternion();
  const _qYaw = new THREE.Quaternion();
  const _e = new THREE.Euler(0, 0, 0, 'YXZ');
  const _s = new THREE.Vector3();
  const _up = new THREE.Vector3(0, 1, 0);
  const _nrm = new THREE.Vector3();
  const _tint = new THREE.Color();
  const _white = new THREE.Color(0xffffff);
  const _dayBounce = new THREE.Color(0xf0f5fb);
  let ringClock = 0;

  function syncPiles(force = false) {
    let dirty = force;
    for (let i = 0; i < pileCount; i++) {
      const p = pileStore.list[i];
      if (!force && Math.abs(p.visualFill - lastFills[i]) < 0.002) continue;
      lastFills[i] = p.visualFill;
      dirty = true;
      const fill = Math.max(0, Math.min(1, p.visualFill));
      const baseScale = (p.radius || 1.45) / 1.45;
      // Visibly shrinks in both height and breadth as snowballs are scooped, regrowing cleanly
      const sxz = baseScale * (0.58 + 0.42 * fill);
      const sy = baseScale * (0.10 + 0.90 * fill);
      _p.set(p.x, pileYs[i] + 0.015, p.z);
      _e.set(0, pileYaws[i], 0);
      _qYaw.setFromEuler(_e);
      if (ctx.normalAt) {
        const n = ctx.normalAt(p.x, p.z);
        _nrm.set(n.x, n.y, n.z).normalize();
        _qSlope.setFromUnitVectors(_up, _nrm);
        _q.identity().slerp(_qSlope, 0.72).multiply(_qYaw);
      } else {
        _q.copy(_qYaw);
      }
      _s.set(sxz, sy, sxz);
      _m.compose(_p, _q, _s);
      pilesMesh.setMatrixAt(i, _m);
    }
    if (dirty) pilesMesh.instanceMatrix.needsUpdate = true;
  }
  syncPiles(true);

  const onQuality = (e) => {
    pilesMesh.castShadow = (e?.detail?.quality || ctx.quality) === 'high';
  };
  ctx.events?.addEventListener?.('quality', onQuality);
  ctx.scene.add(group);

  function setVisible(on) {
    group.visible = !!on;
  }

  function setDriftDensity(mode) {
    const isThin = mode === 'thin';
    thinDriftsMesh.visible = isThin;
    fullDriftsMesh.visible = !isThin;
  }

  function update(dt, sceneTint, nightFactor, activePile = null, gathering = false) {
    if (!group.visible) return;
    if (sceneTint) {
      _tint.copy(_white).lerp(sceneTint, 0.10);
      snowMat.color.copy(_tint);
      if (nightFactor > 0.01) {
        snowMat.emissive.copy(_dayBounce).lerp(sceneTint, Math.min(1, nightFactor));
        snowMat.emissiveIntensity = Math.max(0.18 * (1 - nightFactor), nightFactor * 0.18);
      } else {
        snowMat.emissive.copy(_dayBounce);
        snowMat.emissiveIntensity = 0.20;
      }
    }

    syncPiles(false);

    if (activePile && activePile.stock > 0) {
      ringClock += dt;
      ringMesh.visible = true;
      const gy = heightAt(activePile.x, activePile.z);
      ringMesh.position.set(activePile.x, gy + 0.06, activePile.z);
      if (ctx.normalAt) {
        const nrm = ctx.normalAt(activePile.x, activePile.z);
        _nrm.set(nrm.x, nrm.y, nrm.z).normalize();
        ringMesh.quaternion.setFromUnitVectors(_up, _nrm);
      }
      const pulse = gathering
        ? 1.0 + Math.sin(ringClock * 7.5) * 0.03
        : 1.0 + Math.sin(ringClock * 2.6) * 0.02;
      const rScale = ((activePile.radius || 1.45) / 1.45) * pulse;
      ringMesh.scale.set(rScale, rScale, rScale);
      ringMat.color.setHex(gathering ? 0xffffff : 0xf2f8ff);
      ringMat.opacity = gathering ? 0.26 : 0.16 + Math.sin(ringClock * 2.6) * 0.04;
    } else {
      ringMesh.visible = false;
    }
  }

  return {
    group,
    setVisible,
    setDriftDensity,
    update,
    dispose() {
      ctx.events?.removeEventListener?.('quality', onQuality);
      ctx.scene.remove(group);
      thinDriftsGeo.dispose();
      fullDriftsGeo.dispose();
      pileGeo.dispose();
      snowMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
    },
  };
}
