// Colliders in a uniform grid: vertical prisms (polygons), oriented boxes, cylinders.
const CELL = 16;

function polyFromBox(c) {
  const ca = Math.cos(c.rot || 0), sa = Math.sin(c.rot || 0);
  // frame angle: x' axis = (cos, -sin) in (x, z)
  const ax = [ca, -sa], az = [sa, ca];
  const hw = c.w / 2, hd = c.d / 2;
  const pts = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([u, v]) => [c.x + u * ax[0] + v * az[0], c.z + u * ax[1] + v * az[1]]);
  return pts;
}

export class Collision {
  constructor() { this.grid = new Map(); this.list = []; }
  key(i, j) { return i * 100003 + j; }
  add(c) {
    let col;
    if (c.type === 'cyl') col = { type: 'cyl', x: c.x, z: c.z, r: c.r, y0: c.y0, y1: c.y1 };
    else {
      const pts = c.type === 'box' ? polyFromBox(c) : c.pts;
      if (!pts || pts.length < 3) return;
      col = { type: 'poly', pts, y0: c.y0, y1: c.y1, id: c.id };
    }
    let minx, maxx, minz, maxz;
    if (col.type === 'cyl') { minx = col.x - col.r; maxx = col.x + col.r; minz = col.z - col.r; maxz = col.z + col.r; }
    else {
      minx = minz = Infinity; maxx = maxz = -Infinity;
      for (const [x, z] of col.pts) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
    }
    col.bb = [minx, minz, maxx, maxz];
    this.list.push(col);
    for (let i = Math.floor(minx / CELL); i <= Math.floor(maxx / CELL); i++)
      for (let j = Math.floor(minz / CELL); j <= Math.floor(maxz / CELL); j++) {
        const k = this.key(i, j);
        let a = this.grid.get(k);
        if (!a) { a = []; this.grid.set(k, a); }
        a.push(col);
      }
  }
  removeById(ids) { // only before queries begin (landmark replacement)
    const set = new Set(ids);
    for (const [k, a] of this.grid) this.grid.set(k, a.filter((c) => !set.has(c.id)));
    this.list = this.list.filter((c) => !set.has(c.id));
  }
  // colliders in the cells overlapping (x±r, z±r); reuses one array and a visit stamp (no per-call allocation)
  near(x, z, r) {
    const out = this._near || (this._near = []);
    out.length = 0;
    const stamp = (this._stamp = (this._stamp || 0) + 1);
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++)
      for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
        const a = this.grid.get(this.key(i, j));
        if (a) for (const c of a) if (c._s !== stamp) { c._s = stamp; out.push(c); }
      }
    return out;
  }
  static inside(pts, x, z) {
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i][0], zi = pts[i][1], xj = pts[j][0], zj = pts[j][1];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
    }
    return c;
  }
  // highest collider top under (x,z) that is <= maxY; returns -Infinity if none
  topUnder(x, z, maxY) {
    let best = -Infinity;
    for (const c of this.near(x, z, 0)) {
      if (c.y1 > maxY || c.y1 <= best) continue;
      if (x < c.bb[0] || x > c.bb[2] || z < c.bb[1] || z > c.bb[3]) continue;
      if (c.type === 'cyl') { if (Math.hypot(x - c.x, z - c.z) <= c.r) best = c.y1; }
      else if (Collision.inside(c.pts, x, z)) best = c.y1;
    }
    return best;
  }
  // is the point inside any solid (for camera)
  solidAt(x, y, z) {
    for (const c of this.near(x, z, 0)) {
      if (y < c.y0 || y > c.y1) continue;
      if (x < c.bb[0] || x > c.bb[2] || z < c.bb[1] || z > c.bb[3]) continue;
      if (c.type === 'cyl' ? Math.hypot(x - c.x, z - c.z) <= c.r : Collision.inside(c.pts, x, z)) return true;
    }
    return false;
  }
  // push a circle (x,z,r) out of solids overlapping the vertical span [ya, yb]; returns {x, z, hit}
  resolve(x, z, r, ya, yb) {
    let hit = false;
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      for (const c of this.near(x, z, r)) {
        if (yb < c.y0 || ya > c.y1) continue;
        if (x + r < c.bb[0] || x - r > c.bb[2] || z + r < c.bb[1] || z - r > c.bb[3]) continue;
        if (c.type === 'cyl') {
          const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz), m = c.r + r;
          if (d < m) { const s = d > 1e-6 ? (m - d) / d : 1; x += dx * s; z += dz * (d > 1e-6 ? s : 0) + (d > 1e-6 ? 0 : m); moved = hit = true; }
          continue;
        }
        const pts = c.pts;
        const ins = Collision.inside(pts, x, z);
        let bd = Infinity, bx = 0, bz = 0;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const ax = pts[j][0], az = pts[j][1], ex = pts[i][0] - ax, ez = pts[i][1] - az;
          const L2 = ex * ex + ez * ez || 1;
          let t = ((x - ax) * ex + (z - az) * ez) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
          const qx = ax + ex * t, qz = az + ez * t, d = Math.hypot(x - qx, z - qz);
          if (d < bd) { bd = d; bx = qx; bz = qz; }
        }
        if (ins) {
          const dx = bx - x, dz = bz - z, d = Math.hypot(dx, dz) || 1e-6;
          x = bx + (dx / d) * r; z = bz + (dz / d) * r; moved = hit = true;
        } else if (bd < r) {
          const dx = x - bx, dz = z - bz, d = bd || 1e-6;
          x = bx + (dx / d) * r; z = bz + (dz / d) * r; moved = hit = true;
        }
      }
      if (!moved) break;
    }
    return { x, z, hit };
  }
}
