// Indexed geometry collector shared by the far shell and the near detail. Every vertex carries what the facade shader
// needs (material.js): layers, building index, and the edge's facade layout, so a wall reads the same in both levels.
//
// attributes
//   position f32x3, normal i8x3 (normalised)
//   color   u8x4  (tint rgb, wear)            -> albedo multiplier, grime amount
//   aL      u8x4  (main, trim, base, glass)   -> texture-array layers
//   aB      i16x2 (building index or -1, window schedule class)
//   aF0     f32x4 (u along edge, building base y, first bay start u0, bay width)
//   aF1     i16x4 (window width cm, number of bays, ground storey cm, upper storey cm)
//   aF2     i16x4 (mode, sill cm, head cm, window top limit cm)
//   aF3     i16x4 (edge seed, plinth top cm, belt flag, roof/cornice band cm)
//   aF4     i16x4 (door A: centre u cm, width cm, bottom cm, kind)   kind -1 = none
//   aF5     i16x4 (door B: same)
import * as THREE from 'three';

const ZERO4 = [0, 0, 0, 0];
const NO_DOOR = [0, 0, 0, -1];

export class Geo {
  constructor() {
    this.P = []; this.N = []; this.C = []; this.L = []; this.B = [];
    this.F0 = []; this.F1 = []; this.F2 = []; this.F3 = []; this.F4 = []; this.F5 = [];
    this.I = [];
    this.n = 0;
    this.tris = 0;
    this.reset();
  }
  reset() {
    this.color = [255, 255, 255, 0];
    this.layers = [0, 0, 0, 7];
    this.bld = [-1, 0];
    this.fac = null; // { px, pz, tx, tz, base, u0, bw, f1:[..], f2:[..], f3:[..], d4:[..], d5:[..] }
    this.mode = 0;
  }
  // plain surface: layer only (mode 0); keeps the building index so the shell can hide it
  plain(layer, tint, wear = 0) {
    this.fac = null; this.mode = 0;
    this.layers = [layer, layer, layer, 7];
    this.color = [tint[0], tint[1], tint[2], wear];
  }
  vert(x, y, z, nx, ny, nz) {
    this.P.push(x, y, z);
    this.N.push(Math.round(nx * 127), Math.round(ny * 127), Math.round(nz * 127));
    const c = this.color; this.C.push(c[0], c[1], c[2], c[3]);
    const l = this.layers; this.L.push(l[0], l[1], l[2], l[3]);
    this.B.push(this.bld[0], this.bld[1]);
    const f = this.fac;
    if (f) {
      const u = (x - f.px) * f.tx + (z - f.pz) * f.tz;
      this.F0.push(u, f.base, f.u0, f.bw);
      const m = this.mode;
      this.F1.push(...f.f1); this.F2.push(m, f.f2[1], f.f2[2], f.f2[3]); this.F3.push(...f.f3); this.F4.push(...f.d4); this.F5.push(...f.d5);
    } else {
      this.F0.push(0, 0, 0, 1); this.F1.push(...ZERO4); this.F2.push(0, 0, 0, 0); this.F3.push(...ZERO4); this.F4.push(...NO_DOOR); this.F5.push(...NO_DOOR);
    }
    return this.n++;
  }
  // quad a b c d (counter-clockwise seen from the side the normal n points to)
  quad(a, b, c, d, n) {
    let nx, ny, nz;
    if (n) { [nx, ny, nz] = n; } else {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
      nx = uy * vz - uz * vy; ny = uz * vx - ux * vz; nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    }
    // make the winding agree with the normal
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
    if (gx * nx + gy * ny + gz * nz < 0) { const t = b; b = d; d = t; }
    const i = this.vert(a[0], a[1], a[2], nx, ny, nz);
    this.vert(b[0], b[1], b[2], nx, ny, nz);
    this.vert(c[0], c[1], c[2], nx, ny, nz);
    this.vert(d[0], d[1], d[2], nx, ny, nz);
    this.I.push(i, i + 1, i + 2, i, i + 2, i + 3);
    this.tris += 2;
  }
  tri(a, b, c, n) {
    let [nx, ny, nz] = n;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
    if (gx * nx + gy * ny + gz * nz < 0) { const t = b; b = c; c = t; }
    const i = this.vert(a[0], a[1], a[2], nx, ny, nz);
    this.vert(b[0], b[1], b[2], nx, ny, nz);
    this.vert(c[0], c[1], c[2], nx, ny, nz);
    this.I.push(i, i + 1, i + 2);
    this.tris++;
  }
  // oriented box: centre (cx, y0, cz), half sizes along t (hx) and n (hz), height h; faces: top + 4 sides (+bottom opt)
  box(cx, y0, cz, tx, tz, hx, hz, h, bottom = false, skipBack = false) {
    const nx = -tz, nz = tx; // n = left of t
    const P = (a, b, y) => [cx + tx * a + nx * b, y, cz + tz * a + nz * b];
    const y1 = y0 + h;
    this.quad(P(-hx, -hz, y1), P(hx, -hz, y1), P(hx, hz, y1), P(-hx, hz, y1), [0, 1, 0]);
    if (bottom) this.quad(P(-hx, -hz, y0), P(hx, -hz, y0), P(hx, hz, y0), P(-hx, hz, y0), [0, -1, 0]);
    this.quad(P(-hx, hz, y0), P(hx, hz, y0), P(hx, hz, y1), P(-hx, hz, y1), [nx, 0, nz]);
    if (!skipBack) this.quad(P(-hx, -hz, y0), P(hx, -hz, y0), P(hx, -hz, y1), P(-hx, -hz, y1), [-nx, 0, -nz]);
    this.quad(P(hx, -hz, y0), P(hx, hz, y0), P(hx, hz, y1), P(hx, -hz, y1), [tx, 0, tz]);
    this.quad(P(-hx, -hz, y0), P(-hx, hz, y0), P(-hx, hz, y1), P(-hx, -hz, y1), [-tx, 0, -tz]);
  }
  // vertical cylinder (n sides) for stacks and vents
  cyl(cx, y0, cz, r, h, n = 8) {
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2, am = (a0 + a1) / 2;
      const p0 = [cx + Math.cos(a0) * r, cz + Math.sin(a0) * r], p1 = [cx + Math.cos(a1) * r, cz + Math.sin(a1) * r];
      this.quad([p0[0], y0, p0[1]], [p1[0], y0, p1[1]], [p1[0], y0 + h, p1[1]], [p0[0], y0 + h, p0[1]], [Math.cos(am), 0, Math.sin(am)]);
      this.tri([cx, y0 + h, cz], [p0[0], y0 + h, p0[1]], [p1[0], y0 + h, p1[1]], [0, 1, 0]);
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(this.N), 3, true));
    g.setAttribute('aC', new THREE.BufferAttribute(new Uint8Array(this.C), 4, true));
    g.setAttribute('aL', new THREE.BufferAttribute(new Uint8Array(this.L), 4, false));
    g.setAttribute('aB', new THREE.BufferAttribute(new Int16Array(this.B), 2, false));
    g.setAttribute('aF0', new THREE.Float32BufferAttribute(this.F0, 4));
    g.setAttribute('aF1', new THREE.BufferAttribute(new Int16Array(this.F1), 4, false));
    g.setAttribute('aF2', new THREE.BufferAttribute(new Int16Array(this.F2), 4, false));
    g.setAttribute('aF3', new THREE.BufferAttribute(new Int16Array(this.F3), 4, false));
    g.setAttribute('aF4', new THREE.BufferAttribute(new Int16Array(this.F4), 4, false));
    g.setAttribute('aF5', new THREE.BufferAttribute(new Int16Array(this.F5), 4, false));
    g.setIndex(this.n > 65535 ? new THREE.Uint32BufferAttribute(this.I, 1) : new THREE.Uint16BufferAttribute(this.I, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
