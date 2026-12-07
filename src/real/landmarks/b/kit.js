// T3b facade kit: real-depth building parts for the modern landmarks of the `real` look.
// Everything is built in world space (x east, y up, z south) into one geometry per material id and merged at the end,
// so a landmark costs one draw call per material. UVs are box-projected in metres (u along the face, v up), so a
// photographed material with a 1 m texel scale tiles at its true size whatever the face.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const V = (x, y, z) => [x, y, z];

export function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

export function signedArea(fp) {
  let a = 0;
  for (let i = 0; i < fp.length; i++) { const [x0, z0] = fp[i]; const [x1, z1] = fp[(i + 1) % fp.length]; a += x0 * z1 - x1 * z0; }
  return a / 2;
}

export function pointInPoly(x, z, fp) {
  let inside = false;
  for (let i = 0, j = fp.length - 1; i < fp.length; j = i++) {
    const [xi, zi] = fp[i], [xj, zj] = fp[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function distToPoly(x, z, fp) {
  let d = Infinity;
  for (let i = 0; i < fp.length; i++) {
    const [ax, az] = fp[i], [bx, bz] = fp[(i + 1) % fp.length];
    const dx = bx - ax, dz = bz - az; const l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    d = Math.min(d, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return d;
}

/** Edges of a footprint with outward normals: {i, a, b, L, dx, dz, nx, nz, ang}. Degenerate edges dropped. */
export function edgesOf(fp) {
  const ccw = signedArea(fp) > 0; // in x/z with z south, positive area = clockwise seen from above
  const out = [];
  for (let i = 0; i < fp.length; i++) {
    const a = fp[i], b = fp[(i + 1) % fp.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.05) continue;
    const dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L;
    // outward normal: (-dz, dx) or (dz, -dx) depending on winding
    let nx = -dz, nz = dx;
    const mx = (a[0] + b[0]) / 2 + nx * 0.05, mz = (a[1] + b[1]) / 2 + nz * 0.05;
    if (pointInPoly(mx, mz, fp)) { nx = -nx; nz = -nz; }
    out.push({ i, a, b, L, dx, dz, nx, nz, ang: Math.atan2(nx, nz), ccw });
  }
  return out;
}

/** A local frame on an edge: P(u, y, w) = a + d*u + n*w at height y. */
export function edgeFrame(e) {
  return {
    ...e,
    P: (u, y, w = 0) => V(e.a[0] + e.dx * u + e.nx * w, y, e.a[1] + e.dz * u + e.nz * w),
  };
}

/** Straight frame from an origin, a direction angle and the outward side (for parts not on the footprint). */
export function lineFrame(ax, az, dx, dz, L, nx, nz) {
  const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  return edgeFrame({ a: [ax, az], b: [ax + dx * L, az + dz * L], L, dx, dz, nx, nz });
}

// painted accents (no photographed texture needed): one vertex-coloured material instead of one draw call each
export const PAINT_BUCKET = 'paint';
const hexLin = (h) => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; }; // Color() converts sRGB hex to linear
export const PAINT = {
  paint_white: hexLin(0xeeeeea), paint_blue: hexLin(0x1f3f73), seat_blue: hexLin(0x2a4f8c), seat_silver: hexLin(0x9aa1a8),
  line_white: hexLin(0xf2f2ee), rubber_dark: hexLin(0x2a2b2d), goal_yellow: hexLin(0xe8c22a), bronze_taupe: hexLin(0x5c534e),
  interior_dark: hexLin(0x24272a), interior_ceiling: hexLin(0x8f8d86),
};
let _paint = null;
export function paintMaterial() {
  if (!_paint) { _paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.05 }); _paint.name = 'T3b-paint'; }
  return _paint;
}

export class Kit {
  constructor(name) {
    this.name = name;
    this.buckets = new Map();
    this.tris = 0;
    this.signs = [];
  }

  _b(mat) {
    const paint = PAINT[mat];
    const key = paint ? PAINT_BUCKET : mat;
    let b = this.buckets.get(key);
    if (!b) { b = { p: [], n: [], uv: [], c: paint ? [] : null }; this.buckets.set(key, b); }
    b.cur = paint || null;
    return b;
  }

  /** Triangle with flat normal; uv by box projection. Winding is fixed so the face looks along `want` when given. */
  tri(mat, a, b, c, want) {
    let ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    let vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) return;
    nx /= l; ny /= l; nz /= l;
    if (want && nx * want[0] + ny * want[1] + nz * want[2] < 0) { const t = b; b = c; c = t; nx = -nx; ny = -ny; nz = -nz; }
    const B = this._b(mat);
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    for (const p of [a, b, c]) {
      B.p.push(p[0], p[1], p[2]);
      B.n.push(nx, ny, nz);
      if (ay >= ax && ay >= az) B.uv.push(p[0], p[2]);
      else { const h = Math.hypot(nx, nz); B.uv.push((p[0] * -nz + p[2] * nx) / h, p[1]); }
      if (B.c) B.c.push(B.cur[0], B.cur[1], B.cur[2]);
    }
    this.tris++;
  }

  quad(mat, a, b, c, d, want) { this.tri(mat, a, b, c, want); this.tri(mat, a, c, d, want); }

  /** Arbitrary geometry in world space (any three geometry); keeps its normals, recomputes uv by projection. */
  geom(mat, g) {
    const G = g.index ? g.toNonIndexed() : g;
    const pos = G.attributes.position, nor = G.attributes.normal;
    const B = this._b(mat);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const nx = nor.getX(i), ny = nor.getY(i), nz = nor.getZ(i);
      B.p.push(x, y, z); B.n.push(nx, ny, nz);
      const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
      if (ay >= ax && ay >= az) B.uv.push(x, z);
      else { const h = Math.hypot(nx, nz) || 1; B.uv.push((x * -nz + z * nx) / h, y); }
      if (B.c) B.c.push(B.cur[0], B.cur[1], B.cur[2]);
    }
    this.tris += pos.count / 3;
    if (G !== g) G.dispose();
    g.dispose();
  }

  /** Oriented box: centre, size (along d, y, along n) on a frame direction; `skip` lists faces not to draw. */
  obox(mat, F, u0, u1, y0, y1, w0, w1, skip = '') {
    const P = F.P;
    const n = [F.nx, 0, F.nz], d = [F.dx, 0, F.dz];
    if (!skip.includes('f')) this.quad(mat, P(u0, y0, w1), P(u1, y0, w1), P(u1, y1, w1), P(u0, y1, w1), n);
    if (!skip.includes('k')) this.quad(mat, P(u0, y0, w0), P(u1, y0, w0), P(u1, y1, w0), P(u0, y1, w0), [-n[0], 0, -n[2]]);
    if (!skip.includes('t')) this.quad(mat, P(u0, y1, w0), P(u1, y1, w0), P(u1, y1, w1), P(u0, y1, w1), [0, 1, 0]);
    if (!skip.includes('b')) this.quad(mat, P(u0, y0, w0), P(u1, y0, w0), P(u1, y0, w1), P(u0, y0, w1), [0, -1, 0]);
    if (!skip.includes('l')) this.quad(mat, P(u0, y0, w0), P(u0, y0, w1), P(u0, y1, w1), P(u0, y1, w0), [-d[0], 0, -d[2]]);
    if (!skip.includes('r')) this.quad(mat, P(u1, y0, w0), P(u1, y0, w1), P(u1, y1, w1), P(u1, y1, w0), d);
  }

  /** Axis box in world space rotated by rotY about its centre. */
  box(mat, cx, cy, cz, sx, sy, sz, rotY = 0, skip = '') {
    const c = Math.cos(rotY), s = Math.sin(rotY);
    // frame: d = (cos, -sin), n = (sin, cos), origin on the box's centre line at its -d end
    const F2 = edgeFrame({ a: [cx - c * sx / 2, cz + s * sx / 2], L: sx, dx: c, dz: -s, nx: s, nz: c });
    this.obox(mat, F2, 0, sx, cy - sy / 2, cy + sy / 2, -sz / 2, sz / 2, skip);
  }

  /** Vertical cylinder (or prism) side wall, optional caps. */
  cylinder(mat, cx, cz, r, y0, y1, seg = 24, caps = 't', r1 = r) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const p0 = V(cx + Math.cos(a0) * r, y0, cz + Math.sin(a0) * r), p1 = V(cx + Math.cos(a1) * r, y0, cz + Math.sin(a1) * r);
      const q0 = V(cx + Math.cos(a0) * r1, y1, cz + Math.sin(a0) * r1), q1 = V(cx + Math.cos(a1) * r1, y1, cz + Math.sin(a1) * r1);
      const am = (a0 + a1) / 2;
      this.quad(mat, p0, p1, q1, q0, [Math.cos(am), 0, Math.sin(am)]);
      if (caps.includes('t')) this.tri(mat, V(cx, y1, cz), q0, q1, [0, 1, 0]);
      if (caps.includes('b')) this.tri(mat, V(cx, y0, cz), p0, p1, [0, -1, 0]);
    }
  }

  /** Smooth-shaded dome (spherical cap) with optional standing-seam ribs. */
  dome(mat, cx, cy, cz, r, h, { seg = 40, rings = 12, ribs = 0, ribMat = null } = {}) {
    const g = new THREE.SphereGeometry(r, seg, rings, 0, Math.PI * 2, 0, Math.PI / 2);
    g.scale(1, h / r, 1);
    g.translate(cx, cy, cz);
    g.computeVertexNormals();
    this.geom(mat, g);
    if (ribs && ribMat) {
      for (let k = 0; k < ribs; k++) {
        const a = (k / ribs) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const steps = 10;
        for (let j = 0; j < steps; j++) {
          const t0 = (j / steps) * Math.PI / 2, t1 = ((j + 1) / steps) * Math.PI / 2;
          const rr0 = Math.cos(t0) * (r + 0.03), rr1 = Math.cos(t1) * (r + 0.03);
          const y0 = cy + Math.sin(t0) * (h + 0.03), y1 = cy + Math.sin(t1) * (h + 0.03);
          const wdt = 0.05;
          const px = -sa * wdt, pz = ca * wdt;
          const A = V(cx + ca * rr0 - px, y0, cz + sa * rr0 - pz), B = V(cx + ca * rr0 + px, y0, cz + sa * rr0 + pz);
          const C = V(cx + ca * rr1 + px, y1, cz + sa * rr1 + pz), D = V(cx + ca * rr1 - px, y1, cz + sa * rr1 - pz);
          this.quad(ribMat, A, B, C, D, [ca * Math.cos(t0), Math.sin(t0), sa * Math.cos(t0)]);
        }
      }
    }
  }

  /** Flat polygon (footprint) at height y facing up (or down with dir=-1). */
  slab(mat, fp, y, dir = 1, holes = []) {
    const contour = fp.map(([x, z]) => new THREE.Vector2(x, z));
    const hs = holes.map((h) => h.map(([x, z]) => new THREE.Vector2(x, z)));
    let tris;
    try { tris = THREE.ShapeUtils.triangulateShape(contour, hs); } catch { return; }
    const all = contour.concat(...hs);
    for (const [i, j, k] of tris) {
      this.tri(mat, V(all[i].x, y, all[i].y), V(all[j].x, y, all[j].y), V(all[k].x, y, all[k].y), [0, dir, 0]);
    }
  }

  /** Plain wall face on an edge between u0..u1 and y0..y1 at depth w (outward = +). */
  wall(mat, F, u0, u1, y0, y1, w = 0) {
    const P = F.P;
    this.quad(mat, P(u0, y0, w), P(u1, y0, w), P(u1, y1, w), P(u0, y1, w), [F.nx, 0, F.nz]);
  }

  /** Projecting band (string course, cornice, coping) along an edge. Ends extended by `proj` to close corners. */
  band(mat, F, y0, y1, proj, u0 = 0, u1 = F.L, ext = true) {
    const e0 = ext ? u0 - proj : u0, e1 = ext ? u1 + proj : u1;
    this.obox(mat, F, e0, e1, y0, y1, -0.02, proj, 'k');
  }

  /**
   * Punched-window facade on a frame. `cols` are [u0,u1] openings, `rows` are [y0,y1] openings (absolute y).
   * The wall face is split into piers and spandrels; every opening gets four reveals of `depth` and a fill.
   * zones: [{to: y, mat}] material by height (first zone starts at y0). skip(ci, ri) -> true leaves solid wall.
   */
  punched(F, { y0, y1, zones, cols, rows, depth = 0.22, fill, skip = null, sill = null, head = null, revealMat = null }) {
    const zoneMat = (y) => { for (const z of zones) if (y < z.to - 1e-4) return z.mat; return zones[zones.length - 1].mat; };
    const splitWall = (u0, u1, a, b) => {
      if (b - a < 1e-3 || u1 - u0 < 1e-3) return;
      let lo = a;
      for (const z of zones) {
        if (z.to <= lo + 1e-4) continue;
        const hi = Math.min(b, z.to);
        if (hi > lo) this.wall(z.mat, F, u0, u1, lo, hi);
        lo = hi;
        if (lo >= b - 1e-4) break;
      }
      if (lo < b - 1e-4) this.wall(zones[zones.length - 1].mat, F, u0, u1, lo, b);
    };
    const cs = cols.slice().sort((p, q) => p[0] - q[0]);
    let u = 0;
    for (const [c0, c1] of cs) { splitWall(u, c0, y0, y1); u = c1; }
    splitWall(u, F.L, y0, y1);
    const rs = rows.slice().sort((p, q) => p[0] - q[0]);
    cs.forEach(([c0, c1], ci) => {
      let y = y0;
      rs.forEach(([r0, r1], ri) => {
        if (skip && skip(ci, ri)) return;
        splitWall(c0, c1, y, r0);
        y = r1;
        const rm = revealMat || zoneMat((r0 + r1) / 2);
        const P = F.P;
        const d = [F.dx, 0, F.dz];
        // reveals (jambs face into the opening, head faces down, sill faces up)
        this.quad(rm, P(c0, r0, 0), P(c0, r0, -depth), P(c0, r1, -depth), P(c0, r1, 0), d);
        this.quad(rm, P(c1, r0, 0), P(c1, r0, -depth), P(c1, r1, -depth), P(c1, r1, 0), [-d[0], 0, -d[2]]);
        this.quad(rm, P(c0, r1, 0), P(c1, r1, 0), P(c1, r1, -depth), P(c0, r1, -depth), [0, -1, 0]);
        this.quad(rm, P(c0, r0, 0), P(c1, r0, 0), P(c1, r0, -depth), P(c0, r0, -depth), [0, 1, 0]);
        if (sill) this.obox(sill, F, c0 - 0.06, c1 + 0.06, r0 - 0.09, r0 + 0.01, -0.04, 0.07, 'k');
        if (head) this.obox(head, F, c0 - 0.12, c1 + 0.12, r1, r1 + 0.28, -0.02, 0.035, 'kb');
        if (fill) fill(F, c0, c1, r0, r1, depth, ci, ri);
      });
      splitWall(c0, c1, y, y1);
    });
  }

  /** Glazing in an opening: glass at -depth, a perimeter frame and a mullion grid that stands proud of the glass. */
  glazing(F, c0, c1, r0, r1, depth, { glass, frame, mullU = 0, mullV = 0, transoms = [], fw = 0.07, fd = 0.09, spandrel = null, spandrelRows = [], deep = 0, floors = null }) {
    if (deep > 0) {
      // see-through glazing with a room behind it: floor slabs, ceilings with light strips, dark back and sides
      glass = 'glass_clear';
      const g0 = -depth - 0.03, g1 = -depth - deep;
      const P = F.P;
      this.wall('interior_dark', F, c0, c1, r0, r1, g1);
      this.quad('interior_dark', P(c0, r0, g0), P(c0, r0, g1), P(c0, r1, g1), P(c0, r1, g0), [F.dx, 0, F.dz]);
      this.quad('interior_dark', P(c1, r0, g0), P(c1, r0, g1), P(c1, r1, g1), P(c1, r1, g0), [-F.dx, 0, -F.dz]);
      const fl = (floors || spandrelRows.map(([a]) => a)).filter((y) => y > r0 + 0.5 && y < r1 - 0.5);
      for (const y of [r0, ...fl]) this.quad('concrete', P(c0, y + 0.02, g0), P(c1, y + 0.02, g0), P(c1, y + 0.02, g1), P(c0, y + 0.02, g1), [0, 1, 0]);
      for (const y of [...fl.map((f) => f - 0.35), r1]) {
        this.quad('interior_ceiling', P(c0, y - 0.02, g0), P(c1, y - 0.02, g0), P(c1, y - 0.02, g1), P(c0, y - 0.02, g1), [0, -1, 0]);
        for (const wl of [g0 - 0.9, g0 - 2.4]) if (wl > g1 + 0.3) this.obox('emissive_lamp', F, c0 + 0.4, c1 - 0.4, y - 0.06, y - 0.03, wl - 0.15, wl + 0.15, 't');
      }
      for (const y of fl) this.obox('concrete', F, c0, c1, y - 0.35, y, g1, g0, 'k'); // slab edge behind the spandrel line
    }
    this.wall(glass, F, c0, c1, r0, r1, -depth);
    const w = -depth + fd;
    // perimeter frame
    this.obox(frame, F, c0, c0 + fw, r0, r1, -depth, w, 'kl');
    this.obox(frame, F, c1 - fw, c1, r0, r1, -depth, w, 'kr');
    this.obox(frame, F, c0 + fw, c1 - fw, r0, r0 + fw, -depth, w, 'klrb');
    this.obox(frame, F, c0 + fw, c1 - fw, r1 - fw, r1, -depth, w, 'klrt');
    if (mullU > 0) {
      const n = Math.max(1, Math.round((c1 - c0) / mullU));
      for (let k = 1; k < n; k++) {
        const m = c0 + ((c1 - c0) * k) / n;
        this.obox(frame, F, m - fw / 2, m + fw / 2, r0 + fw, r1 - fw, -depth, w, 'ktb');
      }
    }
    const tv = transoms.slice();
    if (mullV > 0) { const n = Math.max(1, Math.round((r1 - r0) / mullV)); for (let k = 1; k < n; k++) tv.push(r0 + ((r1 - r0) * k) / n); }
    for (const t of tv) if (t > r0 + fw && t < r1 - fw) this.obox(frame, F, c0 + fw, c1 - fw, t - fw / 2, t + fw / 2, -depth, w, 'klr');
    if (spandrel) for (const [s0, s1] of spandrelRows) this.wall(spandrel, F, c0 + fw, c1 - fw, s0, s1, -depth + 0.01);
  }

  /**
   * Arcade of round arches standing on a frame line: piers of width `pier`, arches springing at `spring`, wall to `top`.
   * The soffit and pier sides get `depth`. Behind each arch, `back(F, u0, u1)` builds what shows through.
   */
  arcade(F, { u0, u1, n, pier, y0, spring, top, depth, mat, soffitMat = mat, baseMat = null, baseH = 0, back = null, seg = 14 }) {
    const span = (u1 - u0 - pier * (n + 1)) / n;
    const r = span / 2;
    const P = F.P;
    const nn = [F.nx, 0, F.nz];
    for (let k = 0; k <= n; k++) {
      const p0 = u0 + k * (span + pier), p1 = p0 + pier;
      if (baseMat && baseH > 0) {
        this.obox(baseMat, F, p0 - 0.04, p1 + 0.04, y0, y0 + baseH, -depth - 0.04, 0.05, 'k');
        this.obox(mat, F, p0, p1, y0 + baseH, spring, -depth, 0, 'kbt');
      } else this.obox(mat, F, p0, p1, y0, spring, -depth, 0, 'kbt');
    }
    for (let k = 0; k < n; k++) {
      const a0 = u0 + pier + k * (span + pier), a1 = a0 + span, cu = (a0 + a1) / 2;
      for (let j = 0; j < seg; j++) {
        const t0 = Math.PI - (j / seg) * Math.PI, t1 = Math.PI - ((j + 1) / seg) * Math.PI;
        const x0 = cu + Math.cos(t0) * r, y0a = spring + Math.sin(t0) * r;
        const x1 = cu + Math.cos(t1) * r, y1a = spring + Math.sin(t1) * r;
        // spandrel above the arc up to the top
        this.quad(mat, P(x0, y0a, 0), P(x1, y1a, 0), P(x1, top, 0), P(x0, top, 0), nn);
        // soffit
        const tm = (t0 + t1) / 2;
        this.quad(soffitMat, P(x0, y0a, 0), P(x1, y1a, 0), P(x1, y1a, -depth), P(x0, y0a, -depth), [-Math.cos(tm) * F.dx, -Math.sin(tm), -Math.cos(tm) * F.dz]);
      }
      // keystone-ish voussoir ring: a thin projecting arch band
      if (back) back(F, a0, a1);
    }
    // pier faces above spring up to top
    for (let k = 0; k <= n; k++) {
      const p0 = u0 + k * (span + pier), p1 = p0 + pier;
      this.wall(mat, F, p0, p1, spring, top);
    }
  }

  /** Rooftop mechanical units, vents and a penthouse inside a footprint, away from its edges. */
  roofGear(fp, y, { count = 6, seed = 1, maxH = 3, mat, dark, edge = 4, penthouse = null } = {}) {
    const R = rng(seed);
    let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
    for (const [x, z] of fp) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
    const placed = [];
    let tries = 0;
    while (placed.length < count && tries++ < count * 40) {
      const x = minx + R() * (maxx - minx), z = minz + R() * (maxz - minz);
      const sx = 2 + R() * 3.5, sz = 1.6 + R() * 2.2, sy = Math.min(maxH, 1.1 + R() * 1.4);
      const rad = Math.hypot(sx, sz) / 2;
      if (!pointInPoly(x, z, fp) || distToPoly(x, z, fp) < edge + rad) continue;
      if (placed.some((p) => Math.hypot(p[0] - x, p[1] - z) < p[2] + rad + 1.5)) continue;
      placed.push([x, z, rad]);
      const rot = Math.round(R() * 4) * (Math.PI / 2) + 0;
      this.box(mat, x, y + 0.15, z, sx + 0.3, 0.3, sz + 0.3, rot); // curb
      this.box(mat, x, y + 0.3 + sy / 2, z, sx, sy, sz, rot);
      // louvre lines on the long faces
      for (let k = 1; k < 5; k++) this.box(dark, x, y + 0.3 + (sy * k) / 5, z, sx + 0.02, 0.05, sz + 0.02, rot);
      // fan shroud on top
      this.cylinder(dark, x, z, Math.min(sx, sz) * 0.3, y + 0.3 + sy, y + 0.3 + sy + 0.35, 14, 't');
    }
    if (penthouse) {
      const { x, z, sx, sz, h, rot = 0, wallMat } = penthouse;
      this.box(wallMat || mat, x, y + h / 2, z, sx, h, sz, rot, 'b');
      this.box(dark, x, y + h + 0.1, z, sx + 0.3, 0.2, sz + 0.3, rot);
    }
    return placed;
  }

  /** Stairs rising along a frame from w=w0 (bottom) towards w=w1 (top). */
  stairs(mat, F, u0, u1, yBot, yTop, w0, w1, steps) {
    const rise = (yTop - yBot) / steps, run = (w1 - w0) / steps;
    for (let s = 0; s < steps; s++) {
      const yb = yBot + rise * (s + 1), wa = w0 + run * s;
      this.obox(mat, F, u0, u1, yBot - 0.4, yb, Math.min(wa, w1), Math.max(wa, w1), '');
    }
  }

  /** Simple pipe railing along a frame at w between u0..u1 standing on y(u). */
  railing(mat, F, u0, u1, yAt, w, h = 1.05, postEvery = 1.6) {
    const n = Math.max(1, Math.round((u1 - u0) / postEvery));
    for (let k = 0; k <= n; k++) {
      const u = u0 + ((u1 - u0) * k) / n; const y = yAt(u);
      this.obox(mat, F, u - 0.025, u + 0.025, y, y + h, w - 0.025, w + 0.025, 'b');
    }
    for (let k = 0; k < n; k++) {
      const ua = u0 + ((u1 - u0) * k) / n, ub = u0 + ((u1 - u0) * (k + 1)) / n;
      const ya = yAt(ua) + h, yb = yAt(ub) + h;
      const P = F.P;
      const A = P(ua, ya - 0.03, w + 0.03), B = P(ub, yb - 0.03, w + 0.03), C = P(ub, yb + 0.03, w + 0.03), D = P(ua, ya + 0.03, w + 0.03);
      this.quad(mat, A, B, C, D, [F.nx, 0, F.nz]);
      const A2 = P(ua, ya + 0.03, w - 0.03), B2 = P(ub, yb + 0.03, w - 0.03);
      this.quad(mat, D, C, B2, A2, [0, 1, 0]);
    }
  }

  /**
   * Lettering on a face (plain place names only, drawn into a canvas at load: no shipped asset). Lines of text are
   * fitted into u0..u1 x y0..y1 just proud of the wall. Skipped where there is no DOM (node tests).
   */
  sign(F, u0, u1, y0, y1, lines, { color = '#efe6d2', shadow = 'rgba(0,0,0,0.35)', weight = 600, w = 0.03, serif = true } = {}) {
    this.signs.push({ corners: [F.P(u0, y0, w), F.P(u1, y0, w), F.P(u1, y1, w), F.P(u0, y1, w)], n: [F.nx, 0, F.nz], lines, color, shadow, weight, serif, aspect: (u1 - u0) / (y1 - y0) });
  }

  _signMeshes(group) {
    if (typeof document === 'undefined' || !this.signs.length) return;
    for (const sg of this.signs) {
      const H = 128 * sg.lines.length, W = Math.min(4096, Math.round(H * sg.aspect / 4) * 4 || 4);
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const c2 = cv.getContext('2d');
      if (!c2) continue;
      c2.clearRect(0, 0, W, H);
      const fam = sg.serif ? 'Georgia, "Times New Roman", serif' : 'Helvetica, Arial, sans-serif';
      sg.lines.forEach((t, i) => {
        let size = 96;
        c2.font = `${sg.weight} ${size}px ${fam}`;
        const tw = c2.measureText(t).width; if (tw > W * 0.96) size = Math.floor(size * (W * 0.96) / tw);
        c2.font = `${sg.weight} ${size}px ${fam}`;
        c2.textAlign = 'center'; c2.textBaseline = 'middle';
        const y = (i + 0.5) * (H / sg.lines.length);
        c2.fillStyle = sg.shadow; c2.fillText(t, W / 2 + 2, y + 3);
        c2.fillStyle = sg.color; c2.fillText(t, W / 2, y);
      });
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      const g = new THREE.BufferGeometry();
      const [a, b, c, d] = sg.corners;
      g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute([].concat(...Array(6).fill(sg.n)), 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2));
      const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.25, roughness: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
      m.name = this.name + ':sign'; m.renderOrder = 1; m.matrixAutoUpdate = false; m.updateMatrix();
      group.add(m);
    }
  }

  /** Merge every bucket into one mesh per material. `resolve(id)` returns a THREE.Material. */
  build(resolve, { shadows = true } = {}) {
    const group = new THREE.Group();
    group.name = 'real-landmark:' + this.name;
    for (const [mat, B] of this.buckets) {
      if (!B.p.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(B.p, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(B.n, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(B.uv, 2));
      if (B.c) g.setAttribute('color', new THREE.Float32BufferAttribute(B.c, 3));
      g.computeBoundingSphere(); g.computeBoundingBox();
      const m = new THREE.Mesh(g, mat === PAINT_BUCKET ? paintMaterial() : resolve(mat));
      m.name = this.name + ':' + mat;
      m.userData.materialId = mat;
      m.castShadow = shadows && mat !== 'glass_clear'; m.receiveShadow = true;
      if (mat === 'glass_clear') m.renderOrder = 2;
      m.matrixAutoUpdate = false; m.updateMatrix();
      group.add(m);
    }
    this._signMeshes(group);
    group.userData.triangles = this.tris;
    return group;
  }
}

export { mergeGeometries };
