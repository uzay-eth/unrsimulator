// Where the parked cars stand and what they look like (no three.js here; node tests import it).
//
// roofStalls(b, deck): the open top deck of a parking structure, in stall rows like a painted lot (two 5 m stalls back
//   to back, a 6.5 m aisle, 2.7 m bays) along the deck's longest wall, about half full, never two cars in one bay.
// interiorStalls(b, st, plan): the covered decks, one row of cars nosed in along the openings (where the near level of
//   the building used to put its box cars, same seed and spacing).
// Each car: { x, y, z, yaw, variant, color: linear [r, g, b], interior }. yaw turns the car's +x (its front) to
// (cos yaw, -sin yaw) in (x, z), the same as three's rotation.y.
import { rng, seedOf, inside, polyArea } from '../buildings/util.js';
import { MODE } from '../buildings/style.js';

// Paint colours of cars on US roads (white, black, grey and silver are three quarters of them), as sRGB with a weight.
export const PALETTE = [
  [0xf1f1ee, 23], [0xd9dcdc, 3], // white, pearl
  [0x141517, 18], [0x22262b, 3], // black, off-black
  [0x5c6166, 11], [0x3c4045, 5], // grey, gunmetal
  [0xa9adb1, 10], // silver
  [0x1f3a66, 5], [0x5d7fa8, 2], [0x0f2342, 2], // blue, light blue, navy
  [0x8f1414, 6], [0x5a0f17, 2], // red, maroon
  [0x6e5a44, 2], [0xb8a88a, 2], // brown, beige
  [0x2f4a36, 2], // dark green
  [0xc96b1e, 1], [0xd8b53a, 1], // orange, yellow
];
const PAL_TOTAL = PALETTE.reduce((a, p) => a + p[1], 0);

const toLin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
export function paintFor(r) {
  let t = r() * PAL_TOTAL, hex = PALETTE[0][0];
  for (const [h, w] of PALETTE) { if (t < w) { hex = h; break; } t -= w; }
  const k = 0.94 + r() * 0.1; // a little wear and dirt: no two cars of one colour alike
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((v) => toLin(Math.min(1, (v / 255) * k)));
}

// what campus lots hold: sedans and SUVs most, hatchbacks and pickups (it is Nevada) fewer
export const MIX = [['sedan', 36], ['suv', 34], ['hatch', 16], ['pickup', 14]];
const MIX_TOTAL = MIX.reduce((a, m) => a + m[1], 0);
export function variantFor(r) {
  let t = r() * MIX_TOTAL;
  for (const [v, w] of MIX) { if (t < w) return v; t -= w; }
  return 'sedan';
}

// half length and half width of the stall a variant needs (pickups are long)
export const HALF = { sedan: [2.39, 0.92], hatch: [2.1, 0.89], suv: [2.37, 0.96], pickup: [2.81, 1.0] };

function longestEdge(fp) {
  let best = 0, ang = 0;
  for (let i = 0; i < fp.length; i++) {
    const p = fp[i], q = fp[(i + 1) % fp.length];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l > best) { best = l; ang = Math.atan2(q[1] - p[1], q[0] - p[0]); }
  }
  return ang;
}

// the four corners of a car's footprint grown by `m`, all inside the ring and outside the holes
function fits(b, x, z, fx, fz, hl, hw, m) {
  const px = -fz, pz = fx;
  for (const [a, c] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const cx = x + fx * (hl + m) * a + px * (hw + m) * c, cz = z + fz * (hl + m) * a + pz * (hw + m) * c;
    if (!inside(b.fp, cx, cz)) return false;
    if (b.holes) for (const h of b.holes) if (inside(h, cx, cz)) return false;
  }
  return true;
}

const yawOf = (fx, fz) => Math.atan2(-fz, fx);

// do two parked cars' footprints (grown by m) overlap? separating axes of two rectangles in (x, z)
export function overlaps(a, c, m = 0) {
  const rect = (o) => { const [hl, hw] = HALF[o.variant]; const fx = Math.cos(o.yaw), fz = -Math.sin(o.yaw); return { x: o.x, z: o.z, ax: [[fx, fz], [-fz, fx]], h: [hl + m / 2, hw + m / 2] }; };
  const A = rect(a), C = rect(c);
  if (Math.hypot(A.x - C.x, A.z - C.z) > A.h[0] + A.h[1] + C.h[0] + C.h[1]) return false;
  const dx = C.x - A.x, dz = C.z - A.z;
  for (const [nx, nz] of [...A.ax, ...C.ax]) {
    const ra = A.h[0] * Math.abs(A.ax[0][0] * nx + A.ax[0][1] * nz) + A.h[1] * Math.abs(A.ax[1][0] * nx + A.ax[1][1] * nz);
    const rc = C.h[0] * Math.abs(C.ax[0][0] * nx + C.ax[0][1] * nz) + C.h[1] * Math.abs(C.ax[1][0] * nx + C.ax[1][1] * nz);
    if (Math.abs(dx * nx + dz * nz) > ra + rc) return false;
  }
  return true;
}

export function roofStalls(b, deck, opts = {}) {
  const fill = opts.fill ?? 0.55, cap = opts.cap ?? 240;
  const r = rng(seedOf(b.id + 'roofcars'));
  const ang = longestEdge(b.fp);
  const ax = Math.cos(ang), az = Math.sin(ang); // along the rows
  const px = -az, pz = ax; // across the rows (the way the cars point)
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [x, z] of b.fp) { const u = x * ax + z * az, v = x * px + z * pz; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
  const out = [];
  const BAY = 2.7, PITCH = 16.5;
  // row spines (the line where two stalls meet nose to nose): the first stall starts 0.6 m in from the deck edge
  for (let v = v0 + 0.6 + 5.0; v < v1 - 0.6; v += PITCH) {
    for (const side of [-1, 1]) {
      for (let u = u0 + 0.6 + BAY / 2; u < u1 - 0.6; u += BAY) {
        const variant = variantFor(r), color = paintFor(r);
        const take = r() < fill, flip = r() < 0.15, ju = (r() - 0.5) * 0.3, jv = (r() - 0.5) * 0.2, jy = (r() - 0.5) * 0.06;
        if (!take) continue;
        const [hl, hw] = HALF[variant];
        // nose toward the spine (pulled in), or reversed in; the end that is in stays 0.3 m off the spine, so a long
        // pickup sticks out into the aisle like a real one, and two rows back to back never touch
        const vc = v + side * (0.3 + hl);
        const fx = px * -side * (flip ? -1 : 1), fz = pz * -side * (flip ? -1 : 1);
        const x = ax * (u + ju) + px * (vc + jv), z = az * (u + ju) + pz * (vc + jv);
        if (!fits(b, x, z, fx, fz, hl, hw, 0.15)) continue;
        const car = { x, y: deck, z, yaw: yawOf(fx, fz) + jy, variant, color, interior: false };
        if (out.some((o) => overlaps(o, car, 0.15))) continue;
        out.push(car);
        if (out.length >= cap) return out;
      }
    }
  }
  return out;
}

// the painted stall lines of a roof deck, in the same rows as roofStalls: one line between neighbouring bays that both
// fit on the deck. Each: { x, y, z, yaw, len } (a line of 0.1 m width along the car direction, centred at x, z).
export function roofLines(b, deck) {
  const ang = longestEdge(b.fp);
  const ax = Math.cos(ang), az = Math.sin(ang), px = -az, pz = ax;
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [x, z] of b.fp) { const u = x * ax + z * az, v = x * px + z * pz; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
  const BAY = 2.7, PITCH = 16.5, out = [], seen = new Set();
  for (let v = v0 + 0.6 + 5.0; v < v1 - 0.6; v += PITCH) {
    for (const side of [-1, 1]) {
      const vc = v + side * 2.55;
      for (let u = u0 + 0.6 + BAY / 2; u < u1 - 0.6; u += BAY) {
        const x = ax * u + px * vc, z = az * u + pz * vc;
        if (!fits(b, x, z, px, pz, 2.45, BAY / 2, 0.1)) continue; // the whole bay is on the deck
        for (const du of [-BAY / 2, BAY / 2]) {
          const k = Math.round((u + du) * 10) + ':' + side + ':' + Math.round(v);
          if (seen.has(k)) continue;
          seen.add(k);
          out.push({ x: x + ax * du, y: deck, z: z + az * du, yaw: yawOf(px, pz), len: 4.8 });
        }
        // the row's spine line where two stalls meet nose to nose, one bay long
        const ks = 's:' + Math.round(u * 10) + ':' + Math.round(v);
        if (!seen.has(ks)) { seen.add(ks); out.push({ x: ax * u + px * v, y: deck, z: az * u + pz * v, yaw: yawOf(ax, az), len: BAY }); }
      }
    }
  }
  return out;
}

export function interiorStalls(b, st, plan) {
  const wallH = b.eave - b.base;
  const decks = Math.max(1, Math.round(wallH / st.sh));
  const r = rng(seedOf(b.id + 'pk'));
  const out = [];
  for (let k = 0; k < decks; k++) {
    const y = b.base + k * st.sh + 0.02;
    const level = [];
    for (const e of plan) {
      if (e.hole || e.L < 6) continue;
      for (let x = 2.0; x < e.L - 2.0; x += 2.7) {
        if (r() > 0.62) continue;
        const variant = variantFor(r), color = paintFor(r);
        const [hl, hw] = HALF[variant];
        const back = 0.6 + hl; // nose 0.6 m behind the barrier
        const cx = e.p[0] + e.tx * x - e.nx * back, cz = e.p[1] + e.tz * x - e.nz * back;
        const jy = (r() - 0.5) * 0.05;
        if (!fits(b, cx, cz, e.nx, e.nz, hl, hw, 0.15)) continue; // the whole car inside the deck (courtyards too)
        const car = { x: cx, y, z: cz, yaw: yawOf(e.nx, e.nz) + jy, variant, color, interior: true };
        // corners: two walls' rows meet; the second car that would overlap the first stays out
        if (level.some((o) => overlaps(o, car, 0.2))) continue;
        level.push(car);
        out.push(car);
      }
    }
  }
  return out;
}

// every parked car of the planned buildings (recs from buildings/index.js planAll): roof decks of parking structures
// with a flat open top, and their covered decks; `lines` (optional array) receives the roof decks' stall lines
export function parkedCars(recs, lines = null) {
  const cars = [];
  for (const { b, st, roof, plan } of recs) {
    if (st.arch !== 'parking') continue;
    if (!roof.model.regions && !roof.skirt) {
      const wallH = b.eave - b.base;
      const deck = b.eave - (st.parapet > 0 && wallH > 3 ? st.parapet : 0);
      const area = Math.abs(polyArea(b.fp));
      cars.push(...roofStalls(b, deck, { cap: Math.min(240, Math.round(area / 30)) }));
      if (lines) lines.push(...roofLines(b, deck));
    }
    if (st.mode === MODE.parking) cars.push(...interiorStalls(b, st, plan));
  }
  return cars;
}

