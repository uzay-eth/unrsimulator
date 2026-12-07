import path from 'node:path';
import { inside } from '../../src/world/roads.js';
import { SurfaceIndex } from './surfaces.mjs';

// Shell roof faces outside their supporting footprint (including courtyard holes).
// Ignore ordinary eaves extending less than one metre beyond the exterior wall.
export async function inspectRoofs(root, world, heightAt, record) {
  const { planAll } = await import(path.join(root, 'src/real/buildings/index.js'));
  const { addShell } = await import(path.join(root, 'src/real/buildings/shell.js'));
  const { Geo } = await import(path.join(root, 'src/real/buildings/geo.js'));
  for (const { b, idx, st, plan, roof } of planAll({ world, heightAt }, null).recs) {
    const g = new Geo();
    addShell(g, b, idx, st, plan, roof);
    for (let i = 0; i < g.I.length; i += 3) {
      const a = g.I[i] * 3,
        c = g.I[i + 1] * 3,
        d = g.I[i + 2] * 3;
      if (g.N[a + 1] < 110) continue;
      const x = (g.P[a] + g.P[c] + g.P[d]) / 3,
        z = (g.P[a + 2] + g.P[c + 2] + g.P[d + 2]) / 3;
      const y = (g.P[a + 1] + g.P[c + 1] + g.P[d + 1]) / 3;
      const hole = b.holes?.find((h) => inside(h, x, z));
      if (!hole && inside(b.fp, x, z)) continue;
      let nearest = Infinity;
      const ring = hole || b.fp;
      for (let j = 0; j < ring.length; j++) {
        const [px, pz] = ring[j],
          [qx, qz] = ring[(j + 1) % ring.length],
          dx = qx - px,
          dz = qz - pz;
        const t = Math.max(0, Math.min(1, ((x - px) * dx + (z - pz) * dz) / (dx * dx + dz * dz || 1)));
        nearest = Math.min(nearest, Math.hypot(x - px - t * dx, z - pz - t * dz));
      }
      if (nearest > 1 && y - heightAt(x, z) > 0.65)
        record('unsupported', 'roof ' + b.id, x, z, nearest, 'shell roof overhang beyond wall');
    }
  }
}

// A mapped bridge can have open air below the middle. Check actual section depth
// and approach contact; comparison uses the old road mesh or the new structural mesh.
export function inspectDecks(world, scene, group, heightAt, record) {
  const structure = scene.getObjectByName('bridge-superstructures');
  const surfaces = new SurfaceIndex(
    structure
      ? [structure]
      : group.children.filter((m) => ['real-sidewalks', 'real-roads-asphalt', 'real-rail'].includes(m.name)),
  );
  const bridges = world.roads.filter((r) => r.bridge && !r.tunnel);
  const nodes = new Map();
  for (const r of bridges) for (const p of r.pts) nodes.set(p.join(','), (nodes.get(p.join(',')) || 0) + 1);
  for (const r of bridges) {
    for (let i = 1; i < r.pts.length; i++) {
      const [x, z] = r.pts[i - 1],
        [a, b] = r.pts[i],
        n = Math.max(1, Math.ceil(Math.hypot(a - x, b - z) / 2));
      for (let j = 0; j < n; j++) {
        const t = (j + 0.5) / n,
          px = x + (a - x) * t,
          pz = z + (b - z) * t,
          ground = heightAt(px, pz);
        const ys = surfaces.heights(px, pz).sort((v, w) => w - v);
        if (!ys.length) continue;
        const clearance = ys[0] - ground;
        if (clearance > 0.65 && !ys.some((y) => ys[0] - y >= 0.18 && ys[0] - y <= 1.1))
          record('unsupported', 'deck ' + r.id, px, pz, clearance, 'elevated bridge surface lacks a soffit');
      }
    }
    if (!structure) continue;
    for (const j of [0, r.pts.length - 1]) {
      const end = r.pts[j];
      if (nodes.get(end.join(',')) > 1) continue;
      const inner = r.pts[j === 0 ? 1 : j - 1];
      const x = end[0] + (inner[0] - end[0]) * 0.001,
        z = end[1] + (inner[1] - end[1]) * 0.001;
      const ys = surfaces.heights(x, z),
        ground = heightAt(x, z);
      if (!ys.length || Math.min(...ys) > ground + 0.25)
        record(
          'unsupported',
          'bearing ' + r.id + '@' + j,
          x,
          z,
          ys.length ? Math.min(...ys) - ground : 1,
          'missing bank contact',
        );
    }
  }
}
