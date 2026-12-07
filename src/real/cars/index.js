// Parked cars of the `real` look (wave 3B CARS): instanced, three levels of detail, one shared material.
//
// createParkedCars(ctx, cars, { quality, lines }) -> { group, update(), setQuality(q), stats, dispose() }
//   lines: painted stall lines of the roof decks (placements.js roofLines), one static instanced mesh.
//   cars: placements from ./placements.js. Draw calls: one per variant at level 0 and at level 1, one for every far
//   car (a single generic model scaled per instance), one for the ground contact shadows; a mesh with no car in range
//   is hidden, so it costs nothing. Levels are picked from the camera's distance whenever it has moved a couple of
//   metres; cars on covered decks only count inside the buildings' near radius (farther, the deck walls hide them).
import * as THREE from 'three';
import { VARIANTS, carModel, carSpec } from './models.js';

// distances (m) where a car switches to the next level, and where it is no longer drawn
export const CAR_TIERS = {
  high: { lod0: 34, lod1: 150, far: 900, shadowCast: 0, interior: 170 },
  medium: { lod0: 24, lod1: 100, far: 600, shadowCast: 0, interior: 110 },
  low: { lod0: 16, lod1: 60, far: 320, shadowCast: -1, interior: 0 },
};

// which level each car is drawn at from camera position (cx, cy, cz): 0 near, 1 middle, 2 far, -1 not drawn
export function levelOf(c, cx, cy, cz, tier) {
  const dx = c.x - cx, dy = c.y - cy, dz = c.z - cz;
  const d = dx * dx + dy * dy + dz * dz;
  if (c.interior && (tier.interior <= 0 || d > tier.interior * tier.interior)) return -1;
  // a covered deck above or below the camera's own: seen only through the openings (or not at all, through a slab),
  // so the middle level is enough
  if (c.interior && (dy > 1.5 || dy < -6)) return d < tier.lod1 * tier.lod1 ? 1 : d < tier.far * tier.far ? 2 : -1;
  return d < tier.lod0 * tier.lod0 ? 0 : d < tier.lod1 * tier.lod1 ? 1 : d < tier.far * tier.far ? 2 : -1;
}

export function geometryOf(m) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.nrm, 3));
  g.setAttribute('color', new THREE.BufferAttribute(m.col, 3));
  g.setAttribute('aMat', new THREE.BufferAttribute(m.mat, 3));
  g.computeBoundingSphere();
  return g;
}

// MeshStandardMaterial where each vertex carries its part's roughness and metalness, and body paint takes the
// instance's colour (glass, tyres, lights and trim keep their own)
export function createCarMaterial() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aMat;\nvarying vec2 vRM;')
      .replace('#include <color_vertex>', `#include <color_vertex>
  vRM = aMat.xy;
#ifdef USE_INSTANCING_COLOR
  vColor.xyz = color.xyz * mix(vec3(1.0), instanceColor.xyz, aMat.z);
#endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRM;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = vRM.x;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n  metalnessFactor = vRM.y;');
  };
  mat.customProgramCacheKey = () => 'real-cars-1';
  return mat;
}

// soft dark rounded rectangle under each car (alpha in the green channel, as three reads alphaMap)
function contactShadowTexture() {
  const W = 64, H = 32, data = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const u = Math.abs((i + 0.5) / W - 0.5) * 2, v = Math.abs((j + 0.5) / H - 0.5) * 2;
    // distance outside an inner rectangle, in units of the falloff
    const dx = Math.max(0, u - 0.72) / 0.28, dy = Math.max(0, v - 0.55) / 0.45;
    const d = Math.min(1, Math.hypot(dx, dy));
    const a = Math.round(255 * (1 - d * d) * (1 - 0.25 * Math.max(u, v)));
    const k = (j * W + i) * 4; data[k] = data[k + 1] = data[k + 2] = a; data[k + 3] = 255;
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}

export function createParkedCars(ctx, carList, opts = {}) {
  // roof cars first: the covered-deck cars after them are skipped in one go where the tier draws none
  const cars = [...carList.filter((c) => !c.interior), ...carList.filter((c) => c.interior)];
  const nRoof = cars.findIndex((c) => c.interior) < 0 ? cars.length : cars.findIndex((c) => c.interior);
  let quality = opts.quality || ctx.quality || 'high';
  let tier = CAR_TIERS[quality] || CAR_TIERS.high;
  const group = new THREE.Group();
  group.name = 'parked-cars';
  const material = createCarMaterial();
  const n = cars.length;
  const vIndex = new Map(VARIANTS.map((v, i) => [v, i]));
  // per car: its model matrix, its far (scaled generic) matrix and its contact-shadow matrix
  const M = new Float32Array(n * 16), MF = new Float32Array(n * 16), MS = new Float32Array(n * 16);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), s = new THREE.Vector3();
  const colors = new Float32Array(n * 3);
  const vOf = new Uint8Array(n);
  cars.forEach((c, i) => {
    const sp = carSpec(c.variant);
    q.setFromAxisAngle(up, c.yaw);
    p.set(c.x, c.y, c.z);
    m4.compose(p, q, s.set(1, 1, 1)).toArray(M, i * 16);
    m4.compose(p, q, s.set(sp.L, sp.H, sp.W)).toArray(MF, i * 16);
    p.y += 0.025;
    m4.compose(p, q, s.set(sp.L + 0.5, 1, sp.W + 0.45)).toArray(MS, i * 16);
    colors.set(c.color, i * 3);
    vOf[i] = vIndex.get(c.variant);
  });
  const mk = (geo, cap, name) => {
    const mesh = new THREE.InstancedMesh(geo, material, Math.max(1, cap));
    mesh.name = name;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, cap) * 3), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0; mesh.visible = false;
    mesh.frustumCulled = false; // a few hundred instances spread over the campus; their bounds change every rebucket
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const perVariant = VARIANTS.map((v) => cars.filter((c) => c.variant === v).length);
  const lod0 = VARIANTS.map((v, k) => mk(geometryOf(carModel(v, 0)), perVariant[k], 'cars-near:' + v));
  const lod1 = VARIANTS.map((v, k) => mk(geometryOf(carModel(v, 1)), perVariant[k], 'cars-mid:' + v));
  const far = mk(geometryOf(carModel('sedan', 2)), n, 'cars-far');
  const shadowGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.62, alphaMap: contactShadowTexture(), depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const shadows = new THREE.InstancedMesh(shadowGeo, shadowMat, Math.max(1, n));
  shadows.name = 'cars-contact-shadow';
  shadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  shadows.count = 0; shadows.visible = false; shadows.frustumCulled = false; shadows.renderOrder = 1;
  group.add(shadows);
  // painted stall lines on the roof decks: static, one draw call, drawn only while a roof car is at the near or middle
  // level (so near enough for 10 cm lines to read)
  const lines = opts.lines || [];
  let lineMesh = null;
  if (lines.length) {
    const lineGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const lineMat = new THREE.MeshStandardMaterial({ color: 0xe9e6dc, roughness: 0.85, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    lineMesh = new THREE.InstancedMesh(lineGeo, lineMat, lines.length);
    lineMesh.name = 'cars-stall-lines';
    lines.forEach((l, i) => {
      q.setFromAxisAngle(up, l.yaw);
      lineMesh.setMatrixAt(i, m4.compose(p.set(l.x, l.y + 0.012, l.z), q, s.set(l.len, 1, 0.1)));
    });
    lineMesh.instanceMatrix.needsUpdate = true;
    lineMesh.receiveShadow = true;
    lineMesh.frustumCulled = false;
    group.add(lineMesh);
  }
  const applyShadowCast = () => {
    for (const m of lod0) m.castShadow = tier.shadowCast >= 0;
    for (const m of lod1) m.castShadow = tier.shadowCast >= 1;
  };
  applyShadowCast();
  // drawn (empty) until the first update, so the engine's shader precompile sees the car programs and the first car in
  // view does not stall a frame on a shader link
  for (const m of group.children) m.visible = true;
  ctx.scene.add(group);

  const stats = { cars: n, near: 0, mid: 0, far: 0, rebuckets: 0, quality };
  const cam = new THREE.Vector3();
  let lastX = NaN, lastY = NaN, lastZ = NaN, dirty = true;
  // copy one car's matrix (and colour) into the next free instance of a mesh: plain loops, no per-car allocation
  const put = (mesh, src, i) => {
    const k = mesh.count++;
    const dst = mesh.instanceMatrix.array, o = k * 16, si = i * 16;
    for (let j = 0; j < 16; j++) dst[o + j] = src[si + j];
    if (mesh.instanceColor) { const dc = mesh.instanceColor.array; dc[k * 3] = colors[i * 3]; dc[k * 3 + 1] = colors[i * 3 + 1]; dc[k * 3 + 2] = colors[i * 3 + 2]; }
  };
  const rebucket = () => {
    for (const m of lod0) m.count = 0;
    for (const m of lod1) m.count = 0;
    far.count = 0; shadows.count = 0;
    const end = tier.interior > 0 ? n : nRoof;
    let roofNear = 0;
    for (let i = 0; i < end; i++) {
      const lv = levelOf(cars[i], cam.x, cam.y, cam.z, tier);
      if (lv < 0) continue;
      const v = vOf[i];
      if (lv < 2 && i < nRoof) roofNear++;
      if (lv === 0) { put(lod0[v], M, i); put(shadows, MS, i); }
      else if (lv === 1) { put(lod1[v], M, i); put(shadows, MS, i); }
      else put(far, MF, i);
    }
    for (const m of [...lod0, ...lod1, far, shadows]) {
      m.visible = m.count > 0;
      if (!m.count) continue;
      // upload only the part of the buffers this frame uses
      m.instanceMatrix.clearUpdateRanges(); m.instanceMatrix.addUpdateRange(0, m.count * 16); m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) { m.instanceColor.clearUpdateRanges(); m.instanceColor.addUpdateRange(0, m.count * 3); m.instanceColor.needsUpdate = true; }
    }
    if (lineMesh) lineMesh.visible = roofNear > 0;
    stats.near = lod0.reduce((a, m) => a + m.count, 0); stats.mid = lod1.reduce((a, m) => a + m.count, 0); stats.far = far.count;
    stats.rebuckets++;
  };
  function update() {
    const c = ctx.camera;
    if (!c) return;
    c.getWorldPosition(cam);
    if (dirty || Math.abs(cam.x - lastX) > 3 || Math.abs(cam.y - lastY) > 3 || Math.abs(cam.z - lastZ) > 3) {
      lastX = cam.x; lastY = cam.y; lastZ = cam.z; dirty = false;
      rebucket();
    }
  }
  function setQuality(qq) {
    if (!CAR_TIERS[qq]) return;
    quality = qq; tier = CAR_TIERS[qq]; stats.quality = qq;
    applyShadowCast();
    dirty = true;
  }
  const api = {
    group, update, setQuality, stats, material,
    dispose() {
      ctx.scene.remove(group);
      for (const m of [...lod0, ...lod1, far]) { m.geometry.dispose(); m.dispose?.(); }
      shadowGeo.dispose(); shadowMat.alphaMap.dispose(); shadowMat.dispose(); shadows.dispose?.();
      if (lineMesh) { lineMesh.geometry.dispose(); lineMesh.material.dispose(); lineMesh.dispose?.(); }
      if (typeof window !== 'undefined' && window.__realCars === api) window.__realCars = null;
      material.dispose();
    },
  };
  if (typeof window !== 'undefined') window.__realCars = api;
  return api;
}
