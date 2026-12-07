// Signed distance field of a water polygon (the real lake outline from world.json): positive inside the water,
// negative on land, metres. Built once on a 1 m grid; the waterfowl use it to stay inside the outline, to find the
// bank and to know which way the deep water is.
export function pointInRing(ring, x, z) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
export function distToRing(ring, x, z) {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const ax = ring[j][0], az = ring[j][1], dx = ring[i][0] - ax, dz = ring[i][1] - az;
    const L = dx * dx + dz * dz || 1e-9;
    let t = ((x - ax) * dx + (z - az) * dz) / L;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = ax + dx * t - x, ez = az + dz * t - z;
    const d = ex * ex + ez * ez;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

export function buildWaterField(ring, holes = [], margin = 10, cell = 1) {
  let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
  for (const [x, z] of ring) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
  const x0 = minx - margin, z0 = minz - margin;
  const nx = Math.ceil((maxx - minx + margin * 2) / cell) + 1, nz = Math.ceil((maxz - minz + margin * 2) / cell) + 1;
  const d = new Float32Array(nx * nz);
  const rings = [ring, ...holes];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + i * cell, z = z0 + j * cell;
    let m = Infinity;
    for (const r of rings) m = Math.min(m, distToRing(r, x, z));
    const wet = pointInRing(ring, x, z) && !holes.some((h) => pointInRing(h, x, z));
    d[j * nx + i] = wet ? m : -m;
  }
  const far = -margin;
  function dist(x, z) {
    const fx = (x - x0) / cell, fz = (z - z0) / cell;
    if (fx < 0 || fz < 0 || fx > nx - 1.001 || fz > nz - 1.001) return far;
    const i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j, k = j * nx + i;
    return (d[k] * (1 - tx) + d[k + 1] * tx) * (1 - tz) + (d[k + nx] * (1 - tx) + d[k + nx + 1] * tx) * tz;
  }
  // unit vector toward deeper water (zero when the field is flat)
  function grad(x, z, out) {
    const e = cell;
    let gx = dist(x + e, z) - dist(x - e, z), gz = dist(x, z + e) - dist(x, z - e);
    const l = Math.hypot(gx, gz);
    if (l < 1e-6) { out.x = 0; out.z = 0; return out; }
    out.x = gx / l; out.z = gz / l;
    return out;
  }
  // the deepest point (farthest from every bank): the last refuge of a frightened flock
  let deep = { x: (minx + maxx) / 2, z: (minz + maxz) / 2, d: -1 };
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) if (d[j * nx + i] > deep.d) deep = { x: x0 + i * cell, z: z0 + j * cell, d: d[j * nx + i] };
  return { dist, grad, deep, ring, holes, bb: [minx, minz, maxx, maxz], centre: { x: (minx + maxx) / 2, z: (minz + maxz) / 2 }, radius: Math.hypot(maxx - minx, maxz - minz) / 2 };
}

// Hunt pickups: move point p out of every pickup circle (two passes, circles may touch). Returns true when it moved.
export function pushOff(p, finds, clear) {
  let moved = false;
  if (!finds) return moved;
  for (let pass = 0; pass < 2; pass++) for (const f of finds) {
    const dx = p.x - f.x, dz = p.z - f.z, d = Math.hypot(dx, dz);
    if (d >= clear) continue;
    if (d < 1e-3) p.x = f.x + clear; else { p.x = f.x + (dx / d) * clear; p.z = f.z + (dz / d) * clear; }
    moved = true;
  }
  return moved;
}

// The same, but the place it ends up must satisfy ok(x, z) (on the bank, not in a wall). When the straight push out
// of a circle lands somewhere bad, walk round that circle and take the first good point that is clear of the others.
const _q = { x: 0, z: 0 };
export function pushOffTo(p, finds, clear, ok) {
  const ox = p.x, oz = p.z;
  if (!pushOff(p, finds, clear)) return false;
  if (ok(p.x, p.z)) return true;
  for (const f of finds) {
    if (Math.hypot(ox - f.x, oz - f.z) >= clear && Math.hypot(p.x - f.x, p.z - f.z) > clear + 0.01) continue;
    const a0 = Math.atan2(oz - f.z, ox - f.x);
    for (const da of [0.7, -0.7, 1.4, -1.4, 2.1, -2.1, 2.8, -2.8, 3.14]) {
      _q.x = f.x + Math.cos(a0 + da) * (clear + 0.05); _q.z = f.z + Math.sin(a0 + da) * (clear + 0.05);
      if (!ok(_q.x, _q.z)) continue;
      let free = true;
      for (const g of finds) if (g !== f && Math.hypot(_q.x - g.x, _q.z - g.z) < clear) { free = false; break; }
      if (free) { p.x = _q.x; p.z = _q.z; return true; }
    }
  }
  return true; // nowhere good: p stays where the plain push left it
}
