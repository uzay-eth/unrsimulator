// Recover each soil-disc centre from the actual triangle's UV mapping, including
// the split faces on uneven paving. Merely tagging an area as planted is insufficient.
export function inspectWells(world, mesh, paving) {
  const planted = new Set();
  if (!mesh) return planted;
  const expected = new Map(world.treeWells.map((w) => [[w.x, w.z].join(','), w]));
  const { position: p, uv } = mesh.geometry.attributes;
  const ix = mesh.geometry.index.array;
  const { data: pixels, width, height } = mesh.material.map.image;
  const centerTexel = Math.floor(width / 2) + width * Math.floor(height / 2);
  if (pixels[4 * centerTexel + 3] < 250) return planted;
  for (let j = 0; j < ix.length; j += 3) {
    const a = ix[j],
      b = ix[j + 1],
      c = ix[j + 2],
      u = uv.getX(a),
      v = uv.getY(a);
    const ux = uv.getX(b) - u,
      uy = uv.getY(b) - v,
      vx = uv.getX(c) - u,
      vy = uv.getY(c) - v;
    const det = ux * vy - uy * vx;
    if (Math.abs(det) < 1e-6) continue;
    const alpha = ((0.5 - u) * vy - (0.5 - v) * vx) / det,
      beta = (ux * (0.5 - v) - uy * (0.5 - u)) / det;
    if (alpha < -1e-5 || beta < -1e-5 || alpha + beta > 1.00001) continue;
    const center = (fn) => p[fn](a) + alpha * (p[fn](b) - p[fn](a)) + beta * (p[fn](c) - p[fn](a));
    const x = center('getX'),
      z = center('getZ'),
      y = center('getY');
    const key = [Math.round(x * 10) / 10, Math.round(z * 10) / 10].join(',');
    const w = expected.get(key);
    if (!w || Math.hypot(x - w.x, z - w.z) > 0.001) continue;
    const radius = 0.5 * Math.abs(((p.getX(b) - p.getX(a)) * vy - (p.getX(c) - p.getX(a)) * uy) / det);
    if (radius * 0.85 < w.trunkRadius) continue;
    if (paving.heights(w.x, w.z).some((h) => h > y + 0.001)) continue;
    planted.add(key);
  }
  return planted;
}
