import { placementSurface } from './placement.js';
// Street and path lamps. STYLISED PLACEMENT: OpenStreetMap has no lamp points on this campus, so the posts are placed
// procedurally (every ~25 m along campus footpaths, every ~35-42 m along roads, offset to the edge, never inside a
// building or water) and are not a survey of the real fixtures.
//
// Cost: two instanced draw calls (posts, glowing heads) and NO real lights. Only the lamps within DRAW_R of the camera
// are in the instance buffers (rebucketed when the camera moves 20 m): ~24 + 8 triangles each, so the campus-wide set
// (~81k triangles) is never drawn at once; far pools still read at night through the painted light map. The pools of light on the ground are painted
// once into an R8 texture over the world box (LAMPLIGHT in night.js) and sampled by the terrain and road materials
// (see shaderpatch.js, opts.lamps), scaled by the night factor.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { NIGHT, LAMPLIGHT, lampOn } from './night.js';

const FOOT = new Set(['footway', 'path', 'pedestrian', 'cycleway']);
const MAIN = new Set(['primary', 'secondary', 'tertiary']);
const POOL_RADIUS = 10.5; // metres
const RES = 1.5;          // metres per pixel of the light map
const FRACTION = { high: 1, medium: 0.65, low: 0.4 };
const DRAW_R = { high: 420, medium: 330, low: 250 }; // metres: posts are a pixel or two beyond this
const REBUCKET_M = 20;

// Douglas-Peucker on a closed ring (the Truckee outline has ~10,000 vertices; lamps do not need 10 cm precision)
function simplify(ring, tol) {
  if (ring.length < 80) return ring;
  const keep = new Uint8Array(ring.length);
  keep[0] = keep[ring.length - 1] = 1;
  const stack = [[0, ring.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, az] = ring[a], [bx, bz] = ring[b];
    const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz) || 1e-9;
    let m = -1, md = tol;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((ring[i][0] - ax) * dz - (ring[i][1] - az) * dx) / L; if (d > md) { md = d; m = i; } }
    if (m >= 0) { keep[m] = 1; stack.push([a, m], [m, b]); }
  }
  return ring.filter((_, i) => keep[i]);
}
// ray-cast point in ring without array destructuring (roads.js `inside` allocates per vertex; fine for a few calls, slow for 10^7)
function inside(ring, x, z) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    const zi = a[1], zj = b[1];
    if ((zi > z) !== (zj > z) && x < ((b[0] - a[0]) * (z - zi)) / (zj - zi) + a[0]) c = !c;
  }
  return c;
}
const cellKey = (i, j) => (i + 4096) * 8192 + (j + 4096);

function hash2(a, b) { let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }

export function createLamps(ctx) {
  if (ctx.__lamps) return ctx.__lamps; // idempotent: the engine and createBuildings may both call it
  const t0 = performance.now();
  const { world, heightAt } = ctx;
  const b = world.meta.bounds;

  // ---- spatial index of buildings and water (reject lamps inside) ----
  const CELL = 40;
  const grid = new Map();
  const put = (ring0, kind) => {
    const ring = simplify(ring0, 2.5);
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const [x, z] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const rec = { ring, x0, x1, z0, z1, kind };
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
      const k = cellKey(i, j); let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(rec);
    }
  };
  for (const bl of world.buildings) put(bl.fp, 'b');
  for (const a of world.areas) if (a.kind === 'water') put(a.ring, 'w');
  const blocked = (x, z) => {
    const a = grid.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!a) return false;
    for (const r of a) {
      if (x < r.x0 - 1 || x > r.x1 + 1 || z < r.z0 - 1 || z > r.z1 + 1) continue;
      if (inside(r.ring, x, z)) return true;
      if (r.kind === 'b' && (inside(r.ring, x + 0.9, z) || inside(r.ring, x - 0.9, z) || inside(r.ring, x, z + 0.9) || inside(r.ring, x, z - 0.9))) return true;
    }
    return false;
  };
  const campus = world.meta.campus;
  let cx0 = 1e9, cx1 = -1e9, cz0 = 1e9, cz1 = -1e9;
  if (campus) for (const [x, z] of campus) { cx0 = Math.min(cx0, x); cx1 = Math.max(cx1, x); cz0 = Math.min(cz0, z); cz1 = Math.max(cz1, z); }
  const inCampus = (x, z) => (campus ? x > cx0 && x < cx1 && z > cz0 && z < cz1 && inside(campus, x, z) : Math.abs(x) < 520 && z > -1080 && z < 970);

  // ---- lamps already built by a landmark (the Quad has its own black-iron lamps): give them pools, do not duplicate ----
  const adopted = [];
  const quadGlow = [];
  ctx.scene.traverse((o) => { if (o.isMesh && /the-quad.*glow/i.test(o.name || '')) quadGlow.push(o); });
  for (const m of quadGlow) {
    m.updateWorldMatrix(true, false);
    const p = m.geometry.attributes.position, v = new THREE.Vector3(), cl = new Map();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
      if (v.y < heightAt(v.x, v.z) + 2.5) continue; // lamp globes only
      const k = Math.round(v.x / 1.5) + ',' + Math.round(v.z / 1.5);
      const c = cl.get(k); if (c) { c.x += v.x; c.z += v.z; c.n++; } else cl.set(k, { x: v.x, z: v.z, n: 1 });
    }
    // merge neighbouring cells into one lamp
    const pts = [...cl.values()].map((c) => ({ x: c.x / c.n, z: c.z / c.n }));
    for (const q of pts) if (!adopted.some((a) => Math.hypot(a.x - q.x, a.z - q.z) < 2.5)) adopted.push(q);
  }

  // ---- placement ----
  const lamps = []; // { x, z, ax, az (arm direction), tier }
  const ded = new Map();
  const near = (x, z, d) => {
    const ci = Math.floor(x / d), cj = Math.floor(z / d);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
      const a = ded.get(cellKey(i, j)); if (a) for (const q of a) if (Math.hypot(q[0] - x, q[1] - z) < d) return true;
    }
    return false;
  };
  const MIND = 13;
  const surface = placementSurface(world);
  const add = (x, z, ax, az, tier) => {
    if (surface(x, z)) return;
    if (x < b.minX + 10 || x > b.maxX - 10 || z < b.minZ + 10 || z > b.maxZ - 10) return;
    if (blocked(x, z)) return;
    if (near(x, z, MIND)) return;
    for (const a of adopted) if (Math.hypot(a.x - x, a.z - z) < 8) return;
    const k = cellKey(Math.floor(x / MIND), Math.floor(z / MIND));
    let a = ded.get(k); if (!a) ded.set(k, a = []); a.push([x, z]);
    lamps.push({ x, z, ax, az, tier });
  };
  const walk = (pts, spacing, off, tier, seed, ok) => {
    let carry = spacing * (0.25 + 0.5 * hash2(seed, 7));
    let n = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
      const L = Math.hypot(x1 - x0, z1 - z0);
      if (L < 1e-3) continue;
      const dx = (x1 - x0) / L, dz = (z1 - z0) / L;
      while (carry <= L) {
        const px = x0 + dx * carry, pz = z0 + dz * carry;
        const side = (n++ & 1) ? 1 : -1;
        const nx = -dz * side, nz = dx * side; // unit normal to the lamp's side
        if (ok(px, pz)) add(px + nx * off, pz + nz * off, -nx, -nz, tier);
        carry += spacing;
      }
      carry -= L;
    }
  };
  const roads = world.roads.filter((r) => !r.tunnel && !r.bridge && r.pts.length > 1);
  let seedN = 0;
  // tier 0: campus footpaths (pedestrian areas first)
  for (const r of roads) if (FOOT.has(r.kind) && (r.w ?? 2) >= 2.2) walk(r.pts, 25, (r.w ?? 2.5) / 2 + 0.8, 0, seedN++, inCampus);
  // tier 1: main roads, tier 2: residential streets and service roads inside the campus
  for (const r of roads) if (MAIN.has(r.kind)) walk(r.pts, 35, (r.w ?? 7) / 2 + 1.1, 1, seedN++, () => true);
  for (const r of roads) if (r.kind === 'residential' || (r.kind === 'service' && (r.w ?? 3) >= 4)) walk(r.pts, 42, (r.w ?? 5) / 2 + 1.0, 2, seedN++, r.kind === 'residential' ? () => true : inCampus);
  lamps.sort((p, q) => p.tier - q.tier); // stable: quality levels keep the first N

  // ---- geometry ----
  // ~24 triangles per post: a tapered 5-sided pole, a flat bar for the arm, an octahedron head
  const post = new THREE.CylinderGeometry(0.055, 0.12, 4.3, 5, 1, true); post.translate(0, 2.15, 0);
  const arm = new THREE.BoxGeometry(0.85, 0.07, 0.07); arm.translate(0.42, 4.28, 0);
  const strip = (g) => { g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; };
  const postGeo = mergeGeometries([strip(post), strip(arm)]);
  const head = new THREE.OctahedronGeometry(0.27, 0); head.scale(1, 0.85, 1); head.translate(0.85, 4.16, 0);
  const headGeo = strip(head);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x24262b, roughness: 0.55, metalness: 0.6 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xd9d2bd, roughness: 0.4, metalness: 0, emissive: 0xffb45e, emissiveIntensity: 0 });
  const N = lamps.length;
  const posts = new THREE.InstancedMesh(postGeo, postMat, Math.max(1, N));
  const heads = new THREE.InstancedMesh(headGeo, headMat, Math.max(1, N));
  posts.name = 'lamp-posts'; heads.name = 'lamp-heads';
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s1 = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0), pv = new THREE.Vector3();
  const mats = new Float32Array(Math.max(1, N) * 16); // every lamp's matrix, copied into the buffers on a rebucket
  const LX = new Float32Array(Math.max(1, N)), LZ = new Float32Array(Math.max(1, N));
  lamps.forEach((l, i) => {
    q.setFromAxisAngle(up, Math.atan2(-l.az, l.ax));
    pv.set(l.x, heightAt(l.x, l.z), l.z);
    m.compose(pv, q, s1);
    m.toArray(mats, i * 16); LX[i] = l.x; LZ[i] = l.z;
  });
  for (const mesh of [posts, heads]) {
    mesh.castShadow = false; mesh.receiveShadow = false;
    mesh.frustumCulled = false; // the drawn set surrounds the camera, so a bounding sphere would never cull it
    mesh.count = 0;
    ctx.scene.add(mesh);
  }
  let drawR = DRAW_R[ctx.quality] || DRAW_R.medium, lastCX = 1e9, lastCZ = 1e9, drawn = 0;
  function rebucket(cx, cz) {
    lastCX = cx; lastCZ = cz;
    const r2 = drawR * drawR, pa = posts.instanceMatrix.array, ha = heads.instanceMatrix.array;
    let k = 0;
    for (let i = 0; i < shown; i++) { // lamps are sorted by tier, so a lower quality keeps the first N
      const dx = LX[i] - cx, dz = LZ[i] - cz;
      if (dx * dx + dz * dz > r2) continue;
      const src = mats.subarray(i * 16, i * 16 + 16);
      pa.set(src, k * 16); ha.set(src, k * 16); k++;
    }
    drawn = k;
    posts.count = heads.count = k;
    posts.instanceMatrix.needsUpdate = heads.instanceMatrix.needsUpdate = true;
  }
  const camPos = () => ctx.camera?.position || ctx.getPlayer?.() || null;

  // ---- light map ----
  const W = Math.ceil((b.maxX - b.minX) / RES), H = Math.ceil((b.maxZ - b.minZ) / RES);
  const data = new Uint8Array(W * H);
  const tex = new THREE.DataTexture(data, W, H, THREE.RedFormat, THREE.UnsignedByteType);
  tex.unpackAlignment = 1;
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.flipY = false;
  LAMPLIGHT.map.value = tex;
  LAMPLIGHT.rect.value.set(b.minX, b.minZ, b.minX + W * RES, b.minZ + H * RES);
  function splat(acc, x, z, k) {
    const px = (x - b.minX) / RES, pz = (z - b.minZ) / RES, r = POOL_RADIUS / RES;
    const i0 = Math.max(0, Math.floor(px - r)), i1 = Math.min(W - 1, Math.ceil(px + r));
    const j0 = Math.max(0, Math.floor(pz - r)), j1 = Math.min(H - 1, Math.ceil(pz + r));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = Math.hypot(i + 0.5 - px, j + 0.5 - pz) / r;
      if (d >= 1) continue;
      const f = 1 - d; // smooth falloff, peak under the lamp
      acc[j * W + i] += k * f * f * (3 - 2 * f);
    }
  }
  let shown = N;
  function paint() { // the float accumulator (~13 MB) lives only for this call; quality changes repaint rarely
    const acc = new Float32Array(W * H);
    for (let i = 0; i < shown; i++) { const l = lamps[i]; splat(acc, l.x + l.ax * 0.8, l.z + l.az * 0.8, 0.95 + 0.1 * hash2(i, 3)); }
    for (const a of adopted) splat(acc, a.x, a.z, 1.0);
    for (let i = 0; i < data.length; i++) { const v = acc[i]; data[i] = v >= 1 ? 255 : (v * 255) | 0; }
    tex.needsUpdate = true;
  }
  function applyQuality(qual) {
    shown = Math.max(0, Math.round(N * (FRACTION[qual] ?? 1)));
    drawR = DRAW_R[qual] || DRAW_R.medium;
    paint();
    const c = camPos(); if (c) rebucket(c.x, c.z); else rebucket(0, 0);
  }
  applyQuality(ctx.quality);
  const onQuality = (e) => applyQuality(e.detail?.quality ?? ctx.quality);
  ctx.events?.addEventListener('quality', onQuality);

  let last = -1;
  const api = {
    count: N + adopted.length,
    buildMs: 0,
    shown: () => shown,
    drawn: () => drawn,
    adopted: adopted.length,
    update() {
      const n = ctx.nightFactor ? ctx.nightFactor() : NIGHT.value;
      NIGHT.value = n;
      const on = lampOn(n);
      if (Math.abs(on - last) > 0.004) { last = on; headMat.emissiveIntensity = on * 3.2; }
      const c = camPos();
      if (c) { const dx = c.x - lastCX, dz = c.z - lastCZ; if (dx * dx + dz * dz > REBUCKET_M * REBUCKET_M) rebucket(c.x, c.z); }
    },
    dispose() {
      ctx.events?.removeEventListener('quality', onQuality);
      for (const mesh of [posts, heads]) { ctx.scene.remove(mesh); mesh.dispose(); }
      postGeo.dispose(); headGeo.dispose(); postMat.dispose(); headMat.dispose(); tex.dispose();
      if (ctx.__lamps === api) ctx.__lamps = null;
    },
  };
  api.buildMs = Math.round(performance.now() - t0);
  heads.onBeforeRender = () => api.update(); // also works when the engine does not call update()
  ctx.__lamps = api;
  return api;
}
