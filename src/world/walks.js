// Render two consecutive OSM ways as one stroke. Independent square caps leave
// an uncovered triangle on the outside of a bend and two faces on the inside.
// Keep the source ways intact for pathfinding, labels and seeded encounters.
const kinds = new Set(['footway', 'path', 'cycleway', 'pedestrian']);
export function joinedWalks(roads) {
  const ends = new Map();
  const eligible = (r) => kinds.has(r.kind) && !r.bridge && !r.tunnel && r.pts.length >= 2;
  for (const r of roads.filter(eligible)) {
    for (const p of [r.pts[0], r.pts.at(-1)]) {
      const k = p.join(',');
      if (!ends.has(k)) ends.set(k, []);
      ends.get(k).push(r);
    }
  }
  const used = new Set(),
    result = [];
  for (const road of roads) {
    if (used.has(road)) continue;
    if (!eligible(road)) {
      result.push(road);
      continue;
    }
    used.add(road);
    const pts = road.pts.slice();
    for (let side = 0; side < 2; side++) {
      if (side) pts.reverse();
      for (;;) {
        const last = pts.at(-1),
          pair = ends.get(last.join(','));
        if (pair.length !== 2) break;
        const next = pair.find((r) => !used.has(r));
        if (!next || next.w !== road.w || next.kind !== road.kind || next.layer !== road.layer) break;
        used.add(next);
        const forward = next.pts[0][0] === last[0] && next.pts[0][1] === last[1];
        pts.push(...(forward ? next.pts.slice(1) : next.pts.slice(0, -1).reverse()));
      }
    }
    pts.reverse();
    result.push(pts.length === road.pts.length ? road : { ...road, pts });
  }
  return result;
}

// Intersection of the two parallel offsets at a bend, in units of half-width.
// Bound the miter on a near U-turn so a survey zigzag cannot create a spike.
export function ribbonNormal(points, i) {
  const [x, z] = points[i];
  const [ax, az] = points[Math.max(i - 1, 0)],
    [bx, bz] = points[Math.min(i + 1, points.length - 1)];
  const before = Math.hypot(x - ax, z - az),
    after = Math.hypot(bx - x, bz - z);
  if (!before) return after ? [(z - bz) / after, (bx - x) / after] : [0, 0];
  const nx = (az - z) / before,
    nz = (x - ax) / before;
  if (!after) return [nx, nz];
  const sx = nx + (z - bz) / after,
    sz = nz + (bx - x) / after;
  const len = Math.hypot(sx, sz);
  if (len < 0.001) return [nx, nz];
  const scale = 1 / Math.max(sx * nx + sz * nz, len / 2);
  return [sx * scale, sz * scale];
}

// Realm adds these four promenades around The Quad to the survey ribbons.
// The stem generator reserves their exact footprints too.
export function quadPromenades(frame) {
  if (!frame) return [];
  const x = Math.max(12, frame.hw - 1.4);
  const side = frame.hd - 1.5,
    end = frame.hd - 2.2;
  const lines = [
    [-x, -side, -x, side, 3.8],
    [x, -side, x, side, 3.8],
    [-x - 2, -end, x + 2, -end, 4],
    [-x - 2, end, x + 2, end, 4],
  ];
  return lines.map(([x0, z0, x1, z1, w], i) => ({
    id: 'quad-promenade-' + i,
    kind: 'footway',
    w,
    pts: [frame.toWorld(x0, z0), frame.toWorld(x1, z1)],
  }));
}
