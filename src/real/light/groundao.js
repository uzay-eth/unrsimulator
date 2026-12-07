// Contact shading where buildings meet the ground, for every tier (lane T6). The cheap part of "objects sit on the ground":
// a strip around each building footprint near the camera, 1.8 m wide, that darkens whatever ground material is under it
// (multiplicative blend, so paving stays paving and lawn stays lawn), strongest at the wall. Real walls cut off half the
// sky at their foot; this is that, baked from the footprints in world.json (walls stand exactly where the data says).
// One draw call, no full-screen pass. Rebuilt for the buildings within R of the view when it moves 60 m.
import * as THREE from 'three';

export const GROUND_AO_TIERS = { high: { r: 480, strength: 0.55 }, medium: { r: 360, strength: 0.52 }, low: { r: 240, strength: 0.5 } };
const WIDTH = 2.4;
const WALK_KINDS = new Set(['footway', 'path', 'pedestrian', 'cycleway']);
const WALK_EDGE = 0.35;   // m on the walk side of the edge
const LAWN_EDGE = 0.55;   // m onto the lawn
const WALK_DARK = 0.45;   // relative to a wall foot
const STEP = 4; // m: edges are split so the strip follows the terrain

const VS = /* glsl */ `
attribute float aAO;
varying float vAO;
void main() {
  vAO = aAO;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
}
`;
const FS = /* glsl */ `
uniform float uStrength;
varying float vAO;
void main() {
  float a = vAO * vAO * (3.0 - 2.0 * vAO);
  gl_FragColor = vec4(vec3(1.0 - uStrength * a), 1.0);
}
`;

export function createGroundAO(ctx, quality) {
  const world = ctx.world;
  const buildings = (world && world.buildings) || [];
  let tier = GROUND_AO_TIERS[quality] || GROUND_AO_TIERS.high;
  // precompute centres for the radius test
  const cx = new Float32Array(buildings.length), cz = new Float32Array(buildings.length), rad = new Float32Array(buildings.length);
  buildings.forEach((b, i) => {
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (const [x, z] of b.fp) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
    cx[i] = (minx + maxx) / 2; cz[i] = (minz + maxz) / 2; rad[i] = Math.hypot(maxx - minx, maxz - minz) / 2;
  });
  // walks: where a walk meets the lawn, the grass edge and the joint hold a thin line of shade
  const walks = ((world && world.roads) || []).filter((r) => WALK_KINDS.has(r.kind) && r.pts && r.pts.length > 1);
  const WCELL = 24;
  const wgrid = new Map();
  walks.forEach((r, wi) => {
    const hw = (r.w || 2) / 2;
    for (let k = 0; k + 1 < r.pts.length; k++) {
      const [ax, az] = r.pts[k], [bx, bz] = r.pts[k + 1];
      const i0 = Math.floor((Math.min(ax, bx) - hw) / WCELL), i1 = Math.floor((Math.max(ax, bx) + hw) / WCELL);
      const j0 = Math.floor((Math.min(az, bz) - hw) / WCELL), j1 = Math.floor((Math.max(az, bz) + hw) / WCELL);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const key = i * 100003 + j;
        let a = wgrid.get(key); if (!a) wgrid.set(key, (a = []));
        a.push([ax, az, bx, bz, hw, wi]);
      }
    }
  });
  // true when (x, z) lies on some other walk (so a crossing does not get a dark bar)
  function onOtherWalk(x, z, self) {
    const a = wgrid.get(Math.floor(x / WCELL) * 100003 + Math.floor(z / WCELL));
    if (!a) return false;
    for (const [ax, az, bx, bz, hw, wi] of a) {
      if (wi === self) continue;
      const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-9;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
      const px = ax + dx * t - x, pz = az + dz * t - z;
      if (px * px + pz * pz < (hw + 0.2) ** 2) return true;
    }
    return false;
  }
  const mat = new THREE.ShaderMaterial({
    name: 'real-ground-ao', vertexShader: VS, fragmentShader: FS,
    uniforms: { uStrength: { value: tier.strength } },
    transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
  mesh.name = 'real-ground-ao';
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  ctx.scene.add(mesh);
  let lastX = 1e9, lastZ = 1e9, quads = 0;
  const hAt = ctx.heightAt || (() => 0);

  function rebuild(px, pz) {
    const pos = [], ao = [], idx = [];
    const r = tier.r;
    for (let i = 0; i < buildings.length; i++) {
      const dx = cx[i] - px, dz = cz[i] - pz;
      if (dx * dx + dz * dz > (r + rad[i]) ** 2) continue;
      const fp = buildings[i].fp;
      const n = fp.length;
      if (n < 3) continue;
      let area = 0;
      for (let k = 0; k < n; k++) { const a = fp[k], b = fp[(k + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
      const sgn = area > 0 ? 1 : -1; // outward normal side
      for (let k = 0; k < n; k++) {
        const a = fp[k], b = fp[(k + 1) % n];
        if (a[0] === b[0] && a[1] === b[1]) continue;
        const ex = b[0] - a[0], ez = b[1] - a[1];
        const L = Math.hypot(ex, ez);
        if (L < 0.3) continue;
        // outward normal in x/z (for a counter-clockwise ring in x,z with area > 0 it is (ez, -ex))
        const nx = (ez / L) * sgn, nz = (-ex / L) * sgn;
        const segs = Math.max(1, Math.ceil(L / STEP));
        const base = pos.length / 3;
        for (let s = 0; s <= segs; s++) {
          const t = s / segs;
          // extend the strip a little past the corners so convex corners close up
          const ext = (s === 0 ? -1 : s === segs ? 1 : 0) * 0.6;
          const x = a[0] + ex * t + (ex / L) * ext, z = a[1] + ez * t + (ez / L) * ext;
          const xi = x - nx * 0.15, zi = z - nz * 0.15, xo = x + nx * WIDTH, zo = z + nz * WIDTH;
          pos.push(xi, hAt(xi, zi) + 0.05, zi, xo, hAt(xo, zo) + 0.05, zo);
          ao.push(1, 0);
        }
        for (let s = 0; s < segs; s++) {
          const v = base + s * 2;
          idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
        }
        quads += segs;
      }
    }
    // walk edges within 2/3 of the radius
    const rw = r * 0.67;
    walks.forEach((w, wi) => {
      const hw = (w.w || 2) / 2;
      const p0 = w.pts[0];
      if ((p0[0] - px) ** 2 + (p0[1] - pz) ** 2 > (rw + 400) ** 2) return;
      for (let k = 0; k + 1 < w.pts.length; k++) {
        const [ax, az] = w.pts[k], [bx, bz] = w.pts[k + 1];
        const mx = (ax + bx) / 2 - px, mz = (az + bz) / 2 - pz;
        if (mx * mx + mz * mz > rw * rw) continue;
        const ex = bx - ax, ez = bz - az, L = Math.hypot(ex, ez);
        if (L < 0.5) continue;
        const nx = ez / L, nz = -ex / L;
        const segs = Math.max(1, Math.ceil(L / 2));
        for (const side of [1, -1]) {
          const base = pos.length / 3;
          for (let sI = 0; sI <= segs; sI++) {
            const t = sI / segs;
            const x = ax + ex * t, z = az + ez * t;
            const xe = x + nx * side * hw, ze = z + nz * side * hw;
            const on = onOtherWalk(xe + nx * side * 0.3, ze + nz * side * 0.3, wi) ? 0 : WALK_DARK;
            const xi = xe - nx * side * WALK_EDGE, zi = ze - nz * side * WALK_EDGE;
            const xo = xe + nx * side * LAWN_EDGE, zo = ze + nz * side * LAWN_EDGE;
            pos.push(xi, hAt(xi, zi) + 0.06, zi, xe, hAt(xe, ze) + 0.06, ze, xo, hAt(xo, zo) + 0.06, zo);
            ao.push(on * 0.35, on, 0);
          }
          for (let sI = 0; sI < segs; sI++) {
            const v = base + sI * 3;
            idx.push(v, v + 3, v + 1, v + 1, v + 3, v + 4, v + 1, v + 4, v + 2, v + 2, v + 4, v + 5);
          }
          quads += segs * 2;
        }
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aAO', new THREE.Float32BufferAttribute(ao, 1));
    g.setIndex(idx);
    mesh.geometry.dispose();
    mesh.geometry = g;
  }

  return {
    mesh,
    get quads() { return quads; },
    setTier(q) { tier = GROUND_AO_TIERS[q] || tier; mat.uniforms.uStrength.value = tier.strength; lastX = 1e9; },
    update(px, pz, dayFactor) {
      const step = Math.max(60, tier.r / 3); // m of travel between rebuilds (16-50 ms each on a desktop CPU)
      if ((px - lastX) ** 2 + (pz - lastZ) ** 2 > step * step) { lastX = px; lastZ = pz; quads = 0; rebuild(px, pz); }
      // at night the sky term is small and lamps light from above: keep a softer contact line
      mat.uniforms.uStrength.value = tier.strength * (0.55 + 0.45 * dayFactor);
    },
    dispose() { ctx.scene.remove(mesh); mesh.geometry.dispose(); mat.dispose(); },
  };
}
