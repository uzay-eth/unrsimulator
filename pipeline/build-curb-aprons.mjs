// At a street junction a mapped sidewalk can turn the corner well inside both
// kerbs. A constant-width stroke then leaves a pointed island of bare ground.
// Recover the bounded corner only when both legs actually follow the adjoining
// streets. Never infer paving through mapped landscaping or a building.
import fs from 'node:fs';
import path from 'node:path';
import { placementSurface } from '../src/world/placement.js';
import { joinedWalks } from '../src/world/walks.js';

const street = new Set(['primary', 'secondary', 'tertiary', 'residential', 'service']);
const dist = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1]);
const along = (p, d, t) => [p[0] + d[0] * t, p[1] + d[1] * t];
const dot = (p, q) => p[0] * q[0] + p[1] * q[1];
const direction = (a, b) => [(b[0] - a[0]) / dist(a, b), (b[1] - a[1]) / dist(a, b)];

function contains(ring, p) {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x, z] = ring[i],
      [a, b] = ring[j];
    if (z > p[1] !== b > p[1] && p[0] < x + ((a - x) * (p[1] - z)) / (b - z)) odd = !odd;
  }
  return odd;
}

function overlaps(a, b) {
  if (a.some((p) => contains(b, p)) || b.some((p) => contains(a, p))) return true;
  const side = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return a.some((p, i) => {
    const q = a[(i + 1) % a.length];
    return b.some((r, j) => {
      const s = b[(j + 1) % b.length];
      return side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0;
    });
  });
}

function curbAprons(world) {
  const nodes = new Map();
  for (const r of world.roads) {
    if (!street.has(r.kind) || r.bridge || r.tunnel || r.layer) continue;
    for (const pts of [r.pts, r.pts.slice().reverse()]) {
      const p = pts[0];
      if (pts.length < 2 || !contains(world.meta.campus ?? [], p)) continue;
      let end = 1;
      while (end < pts.length - 1 && dist(p, pts[end]) < 20) end++;
      if (dist(p, pts[end]) < 7) continue;
      const k = p.join(',');
      if (!nodes.has(k)) nodes.set(k, { p, arms: [] });
      nodes.get(k).arms.push({ d: direction(p, pts[end]), width: r.w });
    }
  }
  const walks = joinedWalks(world.roads).filter(
    (r) => r.kind === 'footway' && !r.bridge && !r.tunnel && !r.layer,
  );
  const protectedRings = [...world.buildings.map((b) => b.fp), ...world.areas.map((a) => a.ring)].filter(
    Boolean,
  );
  const result = [];
  for (const { p, arms } of nodes.values()) {
    if (arms.length < 2) continue;
    for (const r of walks) {
      const pts = r.pts;
      const legs = [];
      for (let i = 1; i < pts.length; i++) {
        const start = pts[i - 1],
          end = pts[i],
          len = dist(start, end);
        if (len < 8 || Math.min(dist(start, p), dist(end, p)) > 21) continue;
        const near = dist(start, p) < dist(end, p) ? start : end;
        const far = near === start ? end : start;
        const tangent = direction(near, far);
        const rel = [near[0] - p[0], near[1] - p[1]];
        for (const arm of arms) {
          if (dot(tangent, arm.d) < 0.92 || dot(rel, arm.d) < 0) continue;
          const gap = Math.abs(rel[0] * arm.d[1] - rel[1] * arm.d[0]) - (arm.width + r.w) / 2;
          if (gap < 0 || gap > 2 * r.w) continue;
          const anchor = along(near, tangent, Math.min(24, len));
          const reach = dot([anchor[0] - p[0], anchor[1] - p[1]], arm.d);
          legs.push({ i, near, arm, anchor, streetPoint: along(p, arm.d, reach) });
        }
      }
      for (const a of legs)
        for (const b of legs) {
          if (a.i >= b.i || a.near !== pts[a.i] || b.near !== pts[b.i - 1]) continue;
          if (Math.abs(dot(a.arm.d, b.arm.d)) > 0.65) continue;
          let turnLength = 0;
          for (let j = a.i + 1; j < b.i; j++) turnLength += dist(pts[j - 1], pts[j]);
          if (turnLength > 8) continue;
          const ring = [a.anchor, ...pts.slice(a.i, b.i), b.anchor, b.streetPoint, p, a.streetPoint];
          if (protectedRings.some((fp) => overlaps(ring, fp))) continue;
          result.push({ id: r.id, kind: 'footway', ring });
        }
    }
  }
  return result;
}

const dir = path.resolve(process.argv[2] ?? 'public/data');
const filename = path.join(dir, 'world.json');
const source = fs.readFileSync(filename, 'utf8');
const world = JSON.parse(source);
const previous = world.sidewalkAprons;
delete world.sidewalkAprons;
const aprons = curbAprons(world);
const occupied = placementSurface(world);
const trees = fs.readFileSync(path.join(dir, world.meta.trees.file));
for (const apron of aprons) {
  apron.ring = apron.ring.map((point) => point.map((v) => Number(v.toFixed(2))));
  // Keep existing verge trees and the stable ordering of the LiDAR render buffer.
  // A 1.4 m square tree well keeps concrete clear of the retained stem.
  for (let i = 0; i < trees.length; i += world.meta.trees.stride) {
    const x = trees.readInt16LE(i) / 10,
      z = trees.readInt16LE(i + 2) / 10;
    if (!contains(apron.ring, [x, z]) || occupied(x, z)) continue;
    const well = [
      [-0.7, -0.7],
      [-0.7, 0.7],
      [0.7, 0.7],
      [0.7, -0.7],
    ].map(([dx, dz]) => [+(x + dx).toFixed(2), +(z + dz).toFixed(2)]);
    // A well crossing the boundary needs a polygon difference. Leave that
    // corner unfilled rather than emit an invalid hole.
    if (!well.every((p) => contains(apron.ring, p)) || apron.holes?.some((h) => overlaps(h, well))) {
      apron.skip = true;
      break;
    }
    (apron.holes ??= []).push(well);
  }
}
const rows = aprons.filter((a) => !a.skip);
const field = (value) => ',"sidewalkAprons":' + JSON.stringify(value);
if (JSON.stringify(previous) !== JSON.stringify(rows)) {
  // Preserve the Python builder's decimal formatting and escaped place names.
  if (previous && !source.includes(field(previous)))
    throw Error('Expected compact generated sidewalkAprons field');
  const updated = previous
    ? source.replace(field(previous), field(rows))
    : source.replace(/}(\s*)$/, field(rows) + '}$1');
  fs.writeFileSync(filename, updated);
}
console.log(JSON.stringify(rows));
