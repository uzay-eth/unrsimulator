// "Is this tuft spot blocked?" for src/real/ground/trees.js: inside a building footprint (box padded 1.2 m), inside a
// water/paved/parking area, or within a road's half width. docs/fix/C: answered through a 16 m grid over the campus
// box, so a spot tests only what overlaps its cell instead of all 3,672 buildings, every area and every road segment.
// Every box or segment whose own bounds hold the spot is filed in that spot's cell and the tests are the same, so the
// answer is that of the plain scan (`spotBlockedPlain`, kept for the tests); a spot outside the box tests everything.
import { inside } from './roads.js';

/** The candidates trees.js used inline: building boxes, area boxes and road segments near campus. */
export function spotCandidates(world) {
  const bBoxes = world.buildings.map((bl) => {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const [x, z] of bl.fp) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    return { x0: x0 - 1.2, x1: x1 + 1.2, z0: z0 - 1.2, z1: z1 + 1.2, fp: bl.fp };
  });
  const wBoxes = world.areas.filter((a) => a.kind === 'water' || a.kind === 'paved' || a.kind === 'parking').map((a) => {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const [x, z] of a.ring) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    return { x0, x1, z0, z1, ring: a.ring, kind: a.kind };
  });
  const roadSegs = [];
  for (const r of world.roads) {
    if (r.tunnel) continue;
    const rw = (r.w || 3) * 0.5 + 0.65;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1];
      if (Math.abs(ax) > 650 || Math.abs(az) > 1150) continue;
      roadSegs.push([ax, az, bx, bz, rw]);
    }
  }
  return { bBoxes, wBoxes, roadSegs };
}

function testCell(cell, x, z) {
  for (const b of cell.b) if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && inside(b.fp, x, z)) return true;
  for (const a of cell.w) if (x >= a.x0 && x <= a.x1 && z >= a.z0 && z <= a.z1 && inside(a.ring, x, z)) return true;
  for (const [ax, az, bx, bz, rw] of cell.r) {
    if (x < Math.min(ax, bx) - rw || x > Math.max(ax, bx) + rw || z < Math.min(az, bz) - rw || z > Math.max(az, bz) + rw) continue;
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    if (Math.hypot(ax + dx * t - x, az + dz * t - z) < rw) return true;
  }
  return false;
}

/** The plain scan over every candidate (what trees.js did before). */
export function spotBlockedPlain({ bBoxes, wBoxes, roadSegs }, x, z) {
  return testCell({ b: bBoxes, w: wBoxes, r: roadSegs }, x, z);
}

/** (x, z) -> blocked?, through the grid. */
export function createSpotBlocker({ bBoxes, wBoxes, roadSegs }) {
  const GC = 16, gkey = (i, j) => i * 65536 + j;
  const GI0 = Math.floor(-800 / GC), GI1 = Math.floor(800 / GC), GJ0 = Math.floor(-1300 / GC), GJ1 = Math.floor(1200 / GC);
  const grid = new Map();
  const file = (x0, x1, z0, z1, t, v) => {
    const i0 = Math.max(GI0, Math.floor(x0 / GC)), i1 = Math.min(GI1, Math.floor(x1 / GC));
    const j0 = Math.max(GJ0, Math.floor(z0 / GC)), j1 = Math.min(GJ1, Math.floor(z1 / GC));
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const k = gkey(i, j);
        let c = grid.get(k);
        if (!c) grid.set(k, (c = { b: [], w: [], r: [] }));
        c[t].push(v);
      }
    }
  };
  for (const b of bBoxes) file(b.x0, b.x1, b.z0, b.z1, 'b', b);
  for (const a of wBoxes) file(a.x0, a.x1, a.z0, a.z1, 'w', a);
  for (const sg of roadSegs) {
    const [ax, az, bx, bz, rw] = sg;
    file(Math.min(ax, bx) - rw, Math.max(ax, bx) + rw, Math.min(az, bz) - rw, Math.max(az, bz) + rw, 'r', sg);
  }
  const NONE = { b: [], w: [], r: [] }, ALL = { b: bBoxes, w: wBoxes, r: roadSegs };
  return (x, z) => {
    const gi = Math.floor(x / GC), gj = Math.floor(z / GC);
    return testCell(gi >= GI0 && gi <= GI1 && gj >= GJ0 && gj <= GJ1 ? grid.get(gkey(gi, gj)) || NONE : ALL, x, z);
  };
}
