// Vertical point queries into the built geometry. Barycentric coordinates are in XZ.
export class SurfaceIndex {
  constructor(meshes, cell = 8) {
    this.cell = cell;
    this.cells = new Map();
    for (const mesh of meshes) {
      const p = mesh.geometry.attributes.position.array;
      const indices = mesh.geometry.index.array;
      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i] * 3,
          b = indices[i + 1] * 3,
          c = indices[i + 2] * 3;
        const x = p[a],
          z = p[a + 2],
          dx = p[b] - x,
          dz = p[b + 2] - z,
          ex = p[c] - x,
          ez = p[c + 2] - z;
        const det = dx * ez - dz * ex;
        if (Math.abs(det) < 1e-8) continue;
        const triangle = {
          x,
          z,
          dx,
          dz,
          ex,
          ez,
          det,
          y: p[a + 1],
          dy: p[b + 1] - p[a + 1],
          ey: p[c + 1] - p[a + 1],
          up: det < 0,
        };
        const minI = Math.floor(Math.min(x, p[b], p[c]) / cell),
          maxI = Math.floor(Math.max(x, p[b], p[c]) / cell);
        const minJ = Math.floor(Math.min(z, p[b + 2], p[c + 2]) / cell),
          maxJ = Math.floor(Math.max(z, p[b + 2], p[c + 2]) / cell);
        for (let ci = minI; ci <= maxI; ci++)
          for (let cj = minJ; cj <= maxJ; cj++) {
            const k = ci * 65536 + cj;
            if (!this.cells.has(k)) this.cells.set(k, []);
            this.cells.get(k).push(triangle);
          }
      }
    }
  }
  heights(x, z) {
    const key = Math.floor(x / this.cell) * 65536 + Math.floor(z / this.cell),
      hits = [];
    for (const t of this.cells.get(key) || []) {
      const u = ((x - t.x) * t.ez - (z - t.z) * t.ex) / t.det,
        v = (t.dx * (z - t.z) - t.dz * (x - t.x)) / t.det;
      if (u >= -1e-6 && v >= -1e-6 && u + v <= 1.000001) hits.push(t.y + u * t.dy + v * t.ey);
    }
    return hits;
  }
}
// Compare the vertical hits at a pickup's hover centre to its full bob interval.
export function intersectsPickup(surface, spot) {
  const levels = [...new Set(surface.heights(spot.x, spot.z).map((y) => Math.round((y - spot.y) * 1000)))];
  return levels.some((y) => y >= 120 && y <= 610) || levels.filter((y) => y > 610).length % 2 === 1;
}
export function inspectWalkJoins(world, group, heightAt, record) {
  const names = ['real-sidewalks', 'real-brick-plazas', 'real-roads-asphalt', 'real-dirt-tracks'];
  const surfaces = new SurfaceIndex(group.children.filter((m) => names.includes(m.name)));
  for (const r of world.roads) {
    if (r.bridge || r.tunnel || !['footway', 'path', 'pedestrian', 'cycleway'].includes(r.kind)) continue;
    for (let j = 0; j < r.pts.length; j++) {
      const [x, z] = r.pts[j];
      for (const neighbor of [r.pts[j - 1], r.pts[j + 1]]) {
        if (!neighbor) continue;
        const dx = neighbor[0] - x,
          dz = neighbor[1] - z,
          len = Math.hypot(dx, dz);
        if (!len) continue;
        // Probe just inside the expected width in each approach to a bend or a cap.
        for (const scale of [-0.45, 0, 0.45]) {
          const inset = Math.min(0.2, len / 2),
            off = scale * r.w;
          const px = x + (dx * inset - dz * off) / len,
            pz = z + (dz * inset + dx * off) / len;
          const ground = heightAt(px, pz);
          if (!surfaces.heights(px, pz).some((h) => h > ground - 0.02 && h < ground + 0.65))
            record(
              'walks',
              r.id + '@' + j,
              px,
              pz,
              Math.abs(off),
              'missing coverage at mapped approach, ' + r.id,
            );
        }
      }
    }
  }
}
