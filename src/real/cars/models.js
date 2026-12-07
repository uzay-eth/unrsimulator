// Parked cars for the `real` look: procedural low-poly models, no three.js here (node tests import it).
//
// carModel(variant, lod) -> { pos, nrm, col, mat, tris, length, width, height }
//   pos/nrm: Float32Array xyz per vertex (non-indexed triangles); col: linear rgb per vertex (the part's base colour,
//   white for body paint); mat: per vertex [roughness, metalness, paint] where paint = 1 takes the instance's colour.
// Car frame: +x is the front, +y up, z across; the car stands on y = 0 and is centred on x = z = 0.
//
// Variants: sedan, hatch, suv, pickup. Levels: 0 near (shaped body, glass cabin with pillars, tyres with rims and
// arches, head and tail lights, grille, plates, mirrors, door seams, ~600 triangles), 1 middle (same silhouette,
// simpler rings and wheels, ~200), 2 far (one generic car scaled per instance, ~50).

export const VARIANTS = ['sedan', 'hatch', 'suv', 'pickup'];

const lin = (h) => {
  const c = [(h >> 16) & 255, (h >> 8) & 255, h & 255].map((v) => v / 255);
  return c.map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
};

// part -> base colour (sRGB hex), roughness, metalness, paint (1: multiplied by the instance's body colour)
export const PARTS = {
  paint: { hex: 0xffffff, rough: 0.3, metal: 0.35, paint: 1 },
  glass: { hex: 0x22303e, rough: 0.08, metal: 0.1, paint: 0 },
  tyre: { hex: 0x1b1b1c, rough: 0.9, metal: 0, paint: 0 },
  rim: { hex: 0xc4c8cc, rough: 0.25, metal: 0.9, paint: 0 },
  rimDark: { hex: 0x2c2e31, rough: 0.5, metal: 0.5, paint: 0 },
  trim: { hex: 0x141516, rough: 0.55, metal: 0.1, paint: 0 },
  arch: { hex: 0x0b0b0c, rough: 0.95, metal: 0, paint: 0 },
  under: { hex: 0x1e1e1f, rough: 0.9, metal: 0, paint: 0 },
  head: { hex: 0xeef3f6, rough: 0.08, metal: 0.75, paint: 0 },
  tail: { hex: 0xa3120f, rough: 0.2, metal: 0.15, paint: 0 },
  amber: { hex: 0xd98a1c, rough: 0.25, metal: 0.1, paint: 0 },
  plate: { hex: 0xe8e4d2, rough: 0.6, metal: 0, paint: 0 },
  liner: { hex: 0x222224, rough: 0.85, metal: 0, paint: 0 },
};
const PART_LIN = Object.fromEntries(Object.entries(PARTS).map(([k, p]) => [k, lin(p.hex)]));

// Body profile per variant: stations along the length (u in 0..1 from the rear), each [u, bottom y, top y (belt, hood
// or trunk), half width as a fraction of W/2, top half width as a fraction of W/2]. Cabin: [u, top] stations where
// top 0 means "on the belt" and 1 the roof, with the parts of the segment that ends there.
const SPECS = {
  sedan: {
    L: 4.78, W: 1.84, H: 1.45, r: 0.345, front: 0.96, rear: 1.04,
    body: [[0, 0.34, 0.8, 0.84, 0.74], [0.015, 0.29, 0.9, 0.94, 0.84], [0.05, 0.27, 0.97, 0.99, 0.89], [0.2, 0.26, 1.0, 1, 0.9], [0.72, 0.26, 0.97, 1, 0.9], [0.93, 0.27, 0.83, 0.98, 0.86], [0.985, 0.29, 0.76, 0.93, 0.82], [1, 0.32, 0.71, 0.84, 0.74]],
    cabin: [[0.21, 0], [0.35, 1, 'glass', 'paint'], [0.455, 1, 'paint', 'glass'], [0.475, 1, 'paint', 'trim'], [0.585, 1, 'paint', 'glass'], [0.71, 0, 'glass', 'glass']],
    roofW: 0.13,
  },
  hatch: {
    L: 4.2, W: 1.78, H: 1.48, r: 0.335, front: 0.86, rear: 0.72,
    body: [[0, 0.36, 0.9, 0.86, 0.78], [0.015, 0.3, 0.97, 0.95, 0.86], [0.05, 0.28, 1.0, 0.99, 0.89], [0.7, 0.27, 0.98, 1, 0.9], [0.92, 0.28, 0.84, 0.98, 0.86], [0.985, 0.3, 0.76, 0.93, 0.82], [1, 0.34, 0.71, 0.84, 0.74]],
    cabin: [[0.025, 0], [0.15, 1, 'glass', 'paint'], [0.3, 1, 'paint', 'glass'], [0.322, 1, 'paint', 'trim'], [0.52, 1, 'paint', 'glass'], [0.675, 0, 'glass', 'glass']],
    roofW: 0.13,
  },
  suv: {
    L: 4.74, W: 1.92, H: 1.76, r: 0.385, front: 0.92, rear: 0.97,
    body: [[0, 0.42, 1.06, 0.88, 0.8], [0.012, 0.38, 1.12, 0.96, 0.87], [0.04, 0.37, 1.16, 0.995, 0.9], [0.74, 0.37, 1.15, 1, 0.9], [0.93, 0.39, 1.05, 0.98, 0.88], [0.985, 0.42, 0.97, 0.94, 0.84], [1, 0.45, 0.91, 0.87, 0.78]],
    cabin: [[0.02, 0], [0.06, 1, 'glass', 'paint'], [0.22, 1, 'paint', 'glass'], [0.25, 1, 'paint', 'trim'], [0.42, 1, 'paint', 'glass'], [0.445, 1, 'paint', 'trim'], [0.62, 1, 'paint', 'glass'], [0.745, 0, 'glass', 'glass']],
    roofW: 0.11, rails: true,
  },
  pickup: {
    L: 5.62, W: 2.0, H: 1.88, r: 0.405, front: 0.96, rear: 1.24,
    body: [[0, 0.46, 1.19, 0.95, 0.93], [0.02, 0.43, 1.22, 1, 0.96], [0.4, 0.43, 1.22, 1, 0.95], [0.73, 0.43, 1.22, 1, 0.94], [0.93, 0.45, 1.12, 0.98, 0.9], [0.988, 0.48, 1.04, 0.95, 0.86], [1, 0.51, 0.98, 0.88, 0.8]],
    cabin: [[0.405, 0], [0.415, 1, 'glass', 'paint'], [0.495, 1, 'paint', 'glass'], [0.515, 1, 'paint', 'trim'], [0.615, 1, 'paint', 'glass'], [0.73, 0, 'glass', 'glass']],
    roofW: 0.12, bed: [0.02, 0.4],
  },
};

export function carSpec(variant) {
  const s = SPECS[variant];
  if (!s) throw new Error('unknown car variant ' + variant);
  return s;
}

class Builder {
  constructor() { this.pos = []; this.nrm = []; this.col = []; this.mat = []; }
  // triangle with a flat normal; `out` is a direction the face should point along (the winding flips to match)
  tri(a, b, c, part, out) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) return;
    nx /= l; ny /= l; nz /= l;
    if (out && nx * out[0] + ny * out[1] + nz * out[2] < 0) { [b, c] = [c, b]; nx = -nx; ny = -ny; nz = -nz; }
    const p = PARTS[part], cl = PART_LIN[part];
    for (const v of [a, b, c]) {
      this.pos.push(v[0], v[1], v[2]); this.nrm.push(nx, ny, nz);
      this.col.push(cl[0], cl[1], cl[2]); this.mat.push(p.rough, p.metal, p.paint);
    }
  }
  quad(a, b, c, d, part, out) { this.tri(a, b, c, part, out); this.tri(a, c, d, part, out); }
  // a flat rectangle on a side of the car: plane x = const ('x'), or z = const ('z'), facing `out`
  rectX(x, y0, y1, z0, z1, part, sx) { this.quad([x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0], part, [sx, 0, 0]); }
  rectZ(z, x0, x1, y0, y1, part, sz) { this.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], part, [0, 0, sz]); }
  // axis-aligned box without its bottom face
  box(cx, cy, cz, hx, hy, hz, part) {
    const x0 = cx - hx, x1 = cx + hx, y0 = cy - hy, y1 = cy + hy, z0 = cz - hz, z1 = cz + hz;
    this.rectX(x1, y0, y1, z0, z1, part, 1); this.rectX(x0, y0, y1, z0, z1, part, -1);
    this.rectZ(z1, x0, x1, y0, y1, part, 1); this.rectZ(z0, x0, x1, y0, y1, part, -1);
    this.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], part, [0, 1, 0]);
  }
  // loft: rings of [y, z] points at x stations; partOf(i) gives the part of the face from point i to i+1
  loft(xs, rings, partOf, axisY) {
    for (let s = 0; s < xs.length - 1; s++) {
      const A = rings[s], B = rings[s + 1], n = A.length;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const part = partOf(i, s);
        if (!part) continue;
        const a = [xs[s], A[i][0], A[i][1]], b = [xs[s], A[j][0], A[j][1]], c = [xs[s + 1], B[j][0], B[j][1]], d = [xs[s + 1], B[i][0], B[i][1]];
        const my = (a[1] + b[1] + c[1] + d[1]) / 4, mz = (a[2] + b[2] + c[2] + d[2]) / 4;
        const ay = axisY(s);
        this.quad(a, b, c, d, part, [0, my - ay, mz]);
      }
    }
  }
  cap(x, ring, part, sx) {
    let cy = 0, cz = 0;
    for (const [y, z] of ring) { cy += y; cz += z; }
    cy /= ring.length; cz /= ring.length;
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      this.tri([x, cy, cz], [x, ring[i][0], ring[i][1]], [x, ring[j][0], ring[j][1]], part, [sx, 0, 0]);
    }
  }
}

// body top height and half widths at u, linear between stations
function bodyAt(spec, u) {
  const st = spec.body;
  for (let i = 0; i < st.length - 1; i++) {
    const a = st[i], b = st[i + 1];
    if (u >= a[0] && u <= b[0]) {
      const t = (u - a[0]) / (b[0] - a[0] || 1);
      return a.map((v, k) => v + (b[k] - v) * t);
    }
  }
  return u < st[0][0] ? st[0].slice() : st[st.length - 1].slice();
}

function bodyRing(spec, s, lod) {
  const hw0 = spec.W / 2;
  const yb = s[1], yt = s[2], hw = s[3] * hw0, tw = s[4] * hw0;
  const ys = yt - (yt - yb) * 0.3;
  if (lod === 0) {
    // rounded shoulder: a point between the side and the top, pushed out
    const c = 0.07, ym = ys + (yt - ys) * 0.6, wm = tw + (hw - tw) * 0.72;
    return [[yb, -hw + c], [yb + c, -hw], [ys, -hw], [ym, -wm], [yt, -tw], [yt, tw], [ym, wm], [ys, hw], [yb + c, hw], [yb, hw - c]];
  }
  return [[yb, -hw], [ys, -hw], [yt, -tw], [yt, tw], [ys, hw], [yb, hw]];
}

// smooth the normals across body panels that meet at a shallow angle (shoulders, hood, roof), keep hard edges
function crease(b, cosLimit = Math.cos((32 * Math.PI) / 180)) {
  const n = b.pos.length / 3;
  const key = (i) => Math.round(b.pos[i * 3] * 500) + ',' + Math.round(b.pos[i * 3 + 1] * 500) + ',' + Math.round(b.pos[i * 3 + 2] * 500);
  const groups = new Map();
  for (let i = 0; i < n; i++) { const k = key(i); let g = groups.get(k); if (!g) groups.set(k, (g = [])); g.push(i); }
  const out = b.nrm.slice();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    for (const i of g) {
      const ix = b.nrm[i * 3], iy = b.nrm[i * 3 + 1], iz = b.nrm[i * 3 + 2];
      let sx = 0, sy = 0, sz = 0;
      for (const j of g) {
        const jx = b.nrm[j * 3], jy = b.nrm[j * 3 + 1], jz = b.nrm[j * 3 + 2];
        if (ix * jx + iy * jy + iz * jz >= cosLimit && b.mat[i * 3 + 2] === b.mat[j * 3 + 2] && b.col[i * 3] === b.col[j * 3]) { sx += jx; sy += jy; sz += jz; }
      }
      const l = Math.hypot(sx, sy, sz) || 1;
      out[i * 3] = sx / l; out[i * 3 + 1] = sy / l; out[i * 3 + 2] = sz / l;
    }
  }
  b.nrm = out;
}

function wheel(b, x, r, side, zOut, lod) {
  const N = lod === 0 ? 10 : 6;
  const zIn = zOut - side * 0.22;
  const ring = (rad, z) => Array.from({ length: N }, (_, i) => { const a = (i / N) * Math.PI * 2 + Math.PI / N; return [x + Math.cos(a) * rad, r + Math.sin(a) * rad, z]; });
  const tread0 = ring(r, zOut), tread1 = ring(r, zIn);
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    const a = tread0[i], c = tread0[j];
    const mx = (a[0] + c[0]) / 2 - x, my = (a[1] + c[1]) / 2 - r;
    if (my > r * 0.5) continue; // the top of the tread is inside the wheel arch
    b.quad(tread0[i], tread0[j], tread1[j], tread1[i], 'tyre', [mx, my, 0]);
  }
  const out = [0, 0, side];
  if (lod === 0) {
    const rr = r * 0.64, zr = zOut - side * 0.018; // an 18 mm dish, still outside the body side and the arch
    const side0 = ring(rr, zOut), rimEdge = ring(rr, zr), hub = ring(r * 0.2, zr + side * 0.012), rimIn = ring(rr * 0.92, zr);
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      b.quad(tread0[i], tread0[j], side0[j], side0[i], 'tyre', out); // sidewall
      const a = side0[i], c = side0[j];
      b.quad(side0[i], side0[j], rimEdge[j], rimEdge[i], 'rimDark', [(a[0] + c[0]) / 2 - x, (a[1] + c[1]) / 2 - r, 0].map((v) => -v)); // lip
      b.quad(rimEdge[i], rimEdge[j], rimIn[j], rimIn[i], 'rim', out); // rim barrel edge
      b.quad(rimIn[i], rimIn[j], hub[j], hub[i], i % 2 ? 'rimDark' : 'rim', out); // spokes
      b.tri([x, r, zr + side * 0.018], hub[i], hub[j], 'rim', out); // hub
    }
  } else {
    const rr = r * 0.6;
    const side0 = ring(rr, zOut);
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      b.quad(tread0[i], tread0[j], side0[j], side0[i], 'tyre', out);
      b.tri([x, r, zOut], side0[i], side0[j], 'rim', out);
    }
  }
}

// dark wheel-arch shadow on the body side: a half ring over the tyre (never over the rim), its top below the shoulder
function arch(b, x, r, z, side, yTop, lod) {
  const N = lod === 0 ? 8 : 4, R0 = r * 0.96, R = Math.max(r + 0.03, Math.min(r + 0.09, yTop - r));
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * Math.PI, a1 = ((i + 1) / N) * Math.PI;
    const p = (a, rad) => [x + Math.cos(a) * rad, r + Math.sin(a) * rad, z];
    b.quad(p(a0, R0), p(a0, R), p(a1, R), p(a1, R0), 'arch', [0, 0, side]);
  }
}

// height where the flat body side ends and the shoulder turns in (bodyRing's ys)
const shoulderAt = (spec, u) => { const s = bodyAt(spec, u); return s[2] - (s[2] - s[1]) * 0.3; };

function buildCar(variant, lod) {
  const spec = carSpec(variant);
  const b = new Builder();
  const { L, W, H, r } = spec;
  const X = (u) => -L / 2 + u * L;
  const hw0 = W / 2;
  // ---- lower body ----
  const st = spec.body;
  const xs = st.map((s) => X(s[0]));
  const rings = st.map((s) => bodyRing(spec, s, lod));
  const axis = (s) => (st[s][1] + st[s][2] + st[s + 1][1] + st[s + 1][2]) / 4;
  const n = rings[0].length;
  const topFace = lod === 0 ? 4 : 2;
  b.loft(xs, rings, (i, s) => {
    if (i === n - 1) return 'under';
    if (spec.bed && i === topFace && st[s][0] >= spec.bed[0] - 1e-6 && st[s + 1][0] <= spec.bed[1] + 1e-6) return null; // open bed
    if (lod === 0 && (i === 0 || i === n - 2)) return 'trim'; // rocker chamfers
    return 'paint';
  }, axis);
  b.cap(xs[0], rings[0], 'paint', -1);
  b.cap(xs[xs.length - 1], rings[rings.length - 1], 'paint', 1);
  // ---- cabin (greenhouse) ----
  const cab = spec.cabin;
  const cxs = [], crings = [];
  for (const c of cab) {
    const bs = bodyAt(spec, c[0]);
    const belt = bs[2] - 0.005, hb = bs[4] * hw0 - 0.015;
    const top = c[1] ? H : belt;
    const ht = c[1] ? hb - spec.roofW : hb;
    cxs.push(X(c[0]));
    crings.push([[belt, -hb], [top, -ht], [top, ht], [belt, hb]]);
  }
  const cAxis = (s) => (crings[s][0][0] + crings[s + 1][0][0]) / 2;
  b.loft(cxs, crings, (i, s) => {
    const seg = cab[s + 1];
    if (i === 3) return null; // the bottom sits on the body
    if (i === 1) return seg[2];
    return seg[3];
  }, cAxis);
  // ---- painted pillars along the side edges of the windshield and the rear window (near level) ----
  if (lod === 0) {
    for (let k = 0; k < cab.length - 1; k++) {
      const seg = cab[k + 1];
      if (seg[2] !== 'glass') continue; // only sloped glass tops: windshield, rear window
      const A = crings[k], B = crings[k + 1], xa = cxs[k], xb = cxs[k + 1];
      for (const sd of [-1, 1]) {
        const ia = sd < 0 ? 1 : 2; // the top corner on this side
        const pa = [xa, A[ia][0], A[ia][1]], pb = [xb, B[ia][0], B[ia][1]];
        const qa = [xa, A[ia][0], A[ia][1] - sd * 0.075], qb = [xb, B[ia][0], B[ia][1] - sd * 0.075];
        // 4 mm off the glass along its normal so it never fights the glass for depth
        const ux = pb[0] - pa[0], uy = pb[1] - pa[1], uz = pb[2] - pa[2], vx = qa[0] - pa[0], vy = qa[1] - pa[1], vz = qa[2] - pa[2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const nl = Math.hypot(nx, ny, nz) || 1; if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
        const o = (p) => [p[0] + (nx / nl) * 0.004, p[1] + (ny / nl) * 0.004, p[2] + (nz / nl) * 0.004];
        b.quad(o(pa), o(pb), o(qb), o(qa), 'paint', [nx, ny, nz]);
      }
    }
  }
  // ---- wheels and arches ----
  const xf = L / 2 - spec.front, xr = -L / 2 + spec.rear;
  for (const x of [xf, xr]) {
    for (const side of [-1, 1]) {
      const zs = side * (hw0 + 0.005);
      if (lod < 2) { arch(b, x, r, zs, side, shoulderAt(spec, (x + L / 2) / L) - 0.01, lod); wheel(b, x, r, side, side * (hw0 + 0.032), lod); }
    }
  }
  // ---- lights, grille, plates ----
  const f = st[st.length - 1], rr = st[0];
  const xF = X(1) + 0.008, xR = X(0) - 0.008;
  const fhw = f[3] * hw0, fyb = f[1], fyt = f[2];
  const rhw = rr[3] * hw0, ryb = rr[1], ryt = rr[2];
  for (const s of [-1, 1]) {
    b.rectX(xF, fyt - 0.15, fyt - 0.04, s * fhw * 0.48, s * fhw * 0.86, 'head', 1);
    b.rectX(xR, ryt - 0.17, ryt - 0.05, s * rhw * 0.5, s * rhw * 0.9, 'tail', -1);
  }
  if (lod < 2) {
    b.rectX(xF, fyb + 0.15, fyt - 0.07, -fhw * 0.4, fhw * 0.4, 'trim', 1); // grille
    b.rectX(xF + 0.002, fyb + 0.02, fyb + 0.12, -fhw * 0.72, fhw * 0.72, 'trim', 1); // lower intake / bumper lip
    b.rectX(xR, ryb + 0.02, ryb + 0.1, -rhw * 0.8, rhw * 0.8, 'trim', -1); // rear bumper lip
  }
  if (lod === 0) {
    b.rectX(xF + 0.004, fyb + 0.035, fyb + 0.145, -0.17, 0.17, 'plate', 1);
    b.rectX(xR - 0.002, ryb + 0.13, ryb + 0.27, -0.17, 0.17, 'plate', -1);
    for (const s of [-1, 1]) b.rectX(xF + 0.003, fyt - 0.17, fyt - 0.12, s * fhw * 0.82, s * fhw * 0.9, 'amber', 1);
  }
  // ---- pickup bed: floor, inner walls, rail caps (the body's top is left open over it) ----
  if (spec.bed) {
    const [u0, u1] = spec.bed;
    const bs = bodyAt(spec, (u0 + u1) / 2);
    const yt = bs[2], tw = bs[4] * hw0, iw = tw - 0.07, yf = yt - 0.42;
    const x0 = X(u0), x1 = X(u1);
    b.quad([x0, yf, -iw], [x1, yf, -iw], [x1, yf, iw], [x0, yf, iw], 'liner', [0, 1, 0]); // floor
    for (const sd of [-1, 1]) {
      b.quad([x0, yf, sd * iw], [x1, yf, sd * iw], [x1, yt, sd * iw], [x0, yt, sd * iw], 'liner', [0, 0, -sd]); // inner wall
      b.quad([x0, yt, sd * iw], [x1, yt, sd * iw], [x1, yt, sd * tw], [x0, yt, sd * tw], lod === 0 ? 'trim' : 'paint', [0, 1, 0]); // rail cap
    }
    b.quad([x1, yf, -iw], [x1, yf, iw], [x1, yt, iw], [x1, yt, -iw], 'liner', [-1, 0, 0]); // front wall
    b.quad([x0, yf, -iw], [x0, yf, iw], [x0, yt, iw], [x0, yt, -iw], 'liner', [1, 0, 0]); // tailgate inside
    if (lod === 0) b.rectX(X(0) - 0.009, ryt - 0.03, ryt - 0.0, -rhw * 0.92, rhw * 0.92, 'trim', -1); // tailgate cap
  }
  // ---- near-only details: mirrors, door seams and handles, roof rails ----
  if (lod === 0) {
    const wsU = cab[cab.length - 1][0];
    const bsW = bodyAt(spec, wsU - 0.02);
    const hb = bsW[4] * hw0;
    for (const s of [-1, 1]) {
      b.box(X(wsU - 0.035), bsW[2] + 0.1, s * (hb + 0.1), 0.06, 0.055, 0.1, 'paint');
      b.box(X(wsU - 0.02), bsW[2] + 0.06, s * (hb + 0.02), 0.03, 0.02, 0.03, 'trim');
    }
    // door seams: the windshield base, the middle of each black pillar, and (one pillar) the start of the roof
    const trims = [];
    for (let i = cab.length - 2; i >= 1; i--) if (cab[i + 1][3] === 'trim') trims.push((cab[i][0] + cab[i + 1][0]) / 2);
    const seams = [cab[cab.length - 1][0] + 0.005, ...trims];
    if (trims.length < 2) seams.push(cab.find((c) => c[1])[0]);
    // a seam over a wheel starts above the arch ring, not behind it
    const archTop = (x) => {
      let y = -Infinity;
      for (const xa of [xf, xr]) {
        const R = Math.max(r + 0.03, Math.min(r + 0.09, shoulderAt(spec, (xa + L / 2) / L) - 0.01 - r)), dx = Math.abs(x - xa) + 0.006;
        if (dx < R) y = Math.max(y, r + Math.sqrt(R * R - dx * dx) + 0.01);
      }
      return y;
    };
    for (const s of [-1, 1]) {
      for (const u of seams) {
        const bs = bodyAt(spec, u);
        const y0 = Math.max(bs[1] + 0.09, archTop(X(u))), y1 = shoulderAt(spec, u) - 0.01;
        if (y1 - y0 > 0.08) b.rectZ(s * (bs[3] * hw0 + 0.004), X(u) - 0.006, X(u) + 0.006, y0, y1, 'trim', s);
      }
      for (let i = 0; i < Math.min(2, seams.length - 1); i++) {
        const u = seams[i + 1] + 0.05 * (4.6 / L); // handle near the rear edge of each door
        if (seams[i] - u < 0.05) continue;
        const bs = bodyAt(spec, u), ys = shoulderAt(spec, u);
        if (Math.max(archTop(X(u) - 0.04), archTop(X(u) + 0.025), archTop(X(u) + 0.09)) > ys - 0.09) continue; // over a wheel
        b.rectZ(s * (bs[3] * hw0 + 0.008), X(u) - 0.04, X(u) + 0.09, ys - 0.09, ys - 0.06, 'trim', s);
      }
    }
    if (spec.rails) {
      const roof = cab.filter((c) => c[1]);
      const x0 = X(roof[0][0]) + 0.1, x1 = X(roof[roof.length - 1][0]) - 0.15;
      const bs = bodyAt(spec, roof[1][0]);
      const ht = bs[4] * hw0 - 0.015 - spec.roofW - 0.06;
      for (const s of [-1, 1]) b.box((x0 + x1) / 2, H + 0.035, s * ht, (x1 - x0) / 2, 0.03, 0.025, 'trim');
    }
  }
  if (lod === 0) crease(b);
  return { b, spec };
}

// one generic far car (sedan proportions at 1 m x 1 m x 1 m scale: x length, y height, z width) scaled per instance
function buildFar() {
  const b = new Builder();
  const P = [[-0.5, 0.17, 0.62, 0.47, 0.43], [-0.46, 0.15, 0.68, 0.5, 0.45], [0.42, 0.15, 0.66, 0.5, 0.45], [0.5, 0.17, 0.5, 0.46, 0.42]];
  const xs = P.map((p) => p[0]);
  const rings = P.map(([, yb, yt, hw, tw]) => [[yb, -hw], [yt, -tw], [yt, tw], [yb, hw]]);
  b.loft(xs, rings, (i) => (i === 3 ? null : 'paint'), (s) => (P[s][1] + P[s][2]) / 2);
  b.cap(xs[0], rings[0], 'paint', -1);
  b.cap(xs[3], rings[3], 'paint', 1);
  const cab = [[-0.29, 0.67, 0.44, 0.44], [-0.16, 1, 0.44, 0.36], [0.1, 1, 0.44, 0.36], [0.23, 0.67, 0.44, 0.44]];
  const cr = cab.map(([, top, hb, ht]) => [[0.665, -hb], [top, -ht], [top, ht], [0.665, hb]]);
  b.loft(cab.map((c) => c[0]), cr, (i, s) => (i === 3 ? null : i === 1 ? (s === 1 ? 'paint' : 'glass') : 'glass'), () => 0.7);
  // wheels as dark patches low on the sides
  for (const x of [-0.29, 0.3]) for (const s of [-1, 1]) b.rectZ(s * 0.505, x - 0.075, x + 0.075, 0.0, 0.3, 'tyre', s);
  for (const s of [-1, 1]) b.rectX(0.505, 0.4, 0.48, s * 0.22, s * 0.42, 'head', 1);
  for (const s of [-1, 1]) b.rectX(-0.505, 0.5, 0.58, s * 0.22, s * 0.44, 'tail', -1);
  return b;
}

const cache = new Map();
export function carModel(variant, lod) {
  const k = variant + ':' + lod;
  if (cache.has(k)) return cache.get(k);
  let b, spec;
  if (lod === 2) { b = buildFar(); spec = { L: 1, W: 1, H: 1 }; }
  else ({ b, spec } = buildCar(variant, lod));
  const m = {
    pos: new Float32Array(b.pos), nrm: new Float32Array(b.nrm), col: new Float32Array(b.col), mat: new Float32Array(b.mat),
    tris: b.pos.length / 9, length: spec.L, width: spec.W, height: spec.H,
  };
  cache.set(k, m);
  return m;
}
