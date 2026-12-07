// Alpha-tested planting wells share a single draw. In the Real
// look plaza/parking meshes can be above the sampled DEM. Seat the soil and
// edging on the actual uppermost paving triangle at the stem.
import * as THREE from "three";
import { registerTreeColliders } from "./tree-colliders.js";

// The edging band of the texture spans radius 0.85 to 0.98; it is probed at
// 0.86. The soil is drawn 3.5 cm over its support. A flat disc is kept while
// its plane stays within these bounds of the paving under every edging probe.
const EDGING = 0.86,
  PLANE_ABOVE = 0.1,
  PLANE_BELOW = 0.14;
// A fan spoke is fitted to the edging probe (weight 4) and the rim probe.
const SPOKE_WEIGHT = 4;
// Unweighted least-squares plane y = y0 + dx (x - cx) + dz (z - cz) through the probes.
function leastSquaresPlane(points, cx, cz) {
  let n = 0,
    sx = 0,
    sz = 0,
    sy = 0,
    sxx = 0,
    szz = 0,
    sxz = 0,
    sxy = 0,
    szy = 0;
  for (const p of points) {
    const x = p.x - cx,
      z = p.z - cz;
    n++;
    sx += x;
    sz += z;
    sy += p.y;
    sxx += x * x;
    szz += z * z;
    sxz += x * z;
    sxy += x * p.y;
    szy += z * p.y;
  }
  const mx = sx / n,
    mz = sz / n,
    my = sy / n;
  const cxx = sxx / n - mx * mx,
    czz = szz / n - mz * mz,
    cxz = sxz / n - mx * mz;
  const cxy = sxy / n - mx * my,
    czy = szy / n - mz * my;
  const det = cxx * czz - cxz * cxz;
  const dx = (cxy * czz - czy * cxz) / det,
    dz = (czy * cxx - cxy * cxz) / det;
  return { y: my - dx * mx - dz * mz, dx, dz };
}
function surfacePlanes(wells, heightAt, paving) {
  const cell = 12,
    buckets = new Map();
  const key = (x, z) => x * 65536 + z;
  // Probe the support at the centre and around the rim. A narrow paint band
  // or a single DEM triangle can have a very different normal from its neighbours.
  const planes = wells.map(({ x, z, radius }) => {
    const samples = [{ x, z, y: heightAt(x, z) }];
    for (const fraction of [1, EDGING])
      for (let i = 0; i < 16; i++) {
        const angle = (Math.PI * i) / 8;
        const px = x + fraction * radius * Math.cos(angle),
          pz = z + fraction * radius * Math.sin(angle);
        samples.push({ x: px, z: pz, y: heightAt(px, pz) });
      }
    for (const p of samples) {
      const k = key(Math.floor(p.x / cell), Math.floor(p.z / cell));
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(p);
    }
    return { x, z, radius, samples };
  });
  for (const mesh of paving) {
    const p = mesh.geometry.attributes.position.array,
      ix = mesh.geometry.index.array;
    for (let i = 0; i < ix.length; i += 3) {
      const a = ix[i] * 3,
        b = ix[i + 1] * 3,
        c = ix[i + 2] * 3;
      const x = p[a],
        z = p[a + 2],
        ux = p[b] - x,
        uz = p[b + 2] - z,
        vx = p[c] - x,
        vz = p[c + 2] - z;
      const det = ux * vz - uz * vx;
      if (Math.abs(det) < 1e-7) continue;
      const x0 = Math.floor(Math.min(x, p[b], p[c]) / cell),
        x1 = Math.floor(Math.max(x, p[b], p[c]) / cell);
      const z0 = Math.floor(Math.min(z, p[b + 2], p[c + 2]) / cell),
        z1 = Math.floor(Math.max(z, p[b + 2], p[c + 2]) / cell);
      for (let ci = x0; ci <= x1; ci++)
        for (let cj = z0; cj <= z1; cj++) {
          const local = buckets.get(key(ci, cj));
          if (!local) continue;
          for (const w of local) {
            const u = ((w.x - x) * vz - (w.z - z) * vx) / det,
              v = (ux * (w.z - z) - uz * (w.x - x)) / det;
            if (u < 0 || v < 0 || u + v > 1) continue;
            const uy = p[b + 1] - p[a + 1],
              vy = p[c + 1] - p[a + 1];
            const y = p[a + 1] + u * uy + v * vy;
            if (y < w.y) continue;
            w.y = y;
          }
        }
    }
  }
  return planes;
}

function wellTexture() {
  const size = 64,
    pixels = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const r = Math.hypot(i + 0.5 - size / 2, j + 0.5 - size / 2) / (size / 2);
      const rim = r > 0.85;
      const g = ((i * 47 + j * 31 + i * j * 13) % 17) - 8;
      const k = 4 * (j * size + i);
      pixels.set(
        [
          (rim ? 142 : 94) + g,
          (rim ? 133 : 74) + g,
          (rim ? 116 : 52) + g,
          r < 0.98 ? 255 : 0,
        ],
        k,
      );
    }
  const tex = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}
export function createTreeWells(ctx, paving = []) {
  const wells = ctx.world.treeWells;
  if (!wells?.length) return;
  registerTreeColliders(ctx);
  const pos = [],
    uv = [],
    indices = [];
  for (const w of surfacePlanes(wells, ctx.heightAt, paving)) {
    const [centre, ...probes] = w.samples;
    const rim = probes.slice(0, 16),
      edging = probes.slice(16);
    // Least-squares tangent of the surrounding paving, constrained to pass
    // through the actual surface under the trunk.
    const slope = (axis) =>
      rim.reduce((sum, p) => sum + (p.y - centre.y) * (p[axis] - w[axis]), 0) /
      (8 * w.radius * w.radius);
    const dx = slope("x"),
      dz = slope("z");
    let planeY = (x, z) => centre.y + dx * (x - w.x) + dz * (z - w.z);
    const vertex = (u, v, y) => {
      const i = pos.length / 3;
      pos.push(w.x + w.radius * u, y + 0.035, w.z + w.radius * v);
      uv.push(0.5 + u / 2, 0.5 + v / 2);
      return i;
    };
    const lift = (p) => planeY(p.x, p.z) - p.y;
    const uneven = () =>
      rim.some((p) => Math.abs(lift(p)) > 0.14) ||
      edging.some((p) => lift(p) > PLANE_ABOVE || -lift(p) > PLANE_BELOW);
    // Where the tangent through the trunk misses the edging, try the plane that
    // best fits all 33 probes before giving the well a fan.
    if (uneven()) {
      const fit = leastSquaresPlane(w.samples, w.x, w.z);
      // The soil at the trunk stays visible over the paving under it.
      fit.y = Math.max(fit.y, centre.y - 0.03);
      const before = planeY;
      planeY = (x, z) => fit.y + fit.dx * (x - w.x) + fit.dz * (z - w.z);
      if (uneven()) planeY = before;
    }
    if (uneven()) {
      const centerIndex = vertex(0, 0, centre.y);
      const outer = rim.map((p, i) => {
        const a = edging[i].y - centre.y,
          b = p.y - centre.y;
        const d =
          (SPOKE_WEIGHT * EDGING * a + b) /
          (SPOKE_WEIGHT * EDGING * EDGING + 1);
        return vertex(
          (p.x - w.x) / w.radius,
          (p.z - w.z) / w.radius,
          centre.y + d,
        );
      });
      for (let i = 0; i < outer.length; i++)
        indices.push(centerIndex, outer[(i + 1) % outer.length], outer[i]);
    } else {
      for (const [u, v] of [
        [-Math.sqrt(3), -1],
        [0, 2],
        [Math.sqrt(3), -1],
      ]) {
        indices.push(
          vertex(u, v, planeY(w.x + w.radius * u, w.z + w.radius * v)),
        );
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    map: wellTexture(),
    alphaTest: 0.45,
    roughness: 1,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -4,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "tree-wells";
  mesh.receiveShadow = true;
  ctx.scene.add(mesh);
  return mesh;
}
