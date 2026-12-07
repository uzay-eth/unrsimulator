// Generic buildings: OSM footprint extruded to lidar eave height with a roof form from the lidar fit.
// All buildings go into one merged mesh (one draw call + shadow pass). Windows are drawn in the shader.
// M2 detail: parapets and rooftop units on flat roofs, entrances (door + canopy) facing the nearest footpath, a base
// course and brick/concrete texture in the shader, and windows that follow a per-class evening schedule (night.js HOUR).
import * as THREE from 'three';
import { NIGHT, HOUR, LAMPLIGHT } from './night.js';
import { inside } from './roads.js';
import { createLamps } from './lamps.js';

function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; }

const HOUSE = new Set(['house', 'residential', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'cabin', 'duplex']);
const SMALL = new Set(['garage', 'garages', 'shed', 'carport', 'roof', 'hut', 'kiosk', 'service', 'storage_tank']);

// Window schedule classes (index into the table in the fragment shader)
export const CLASS = { other: 0, academic: 1, dorm: 2, apartments: 3, house: 4 };
const DORM_NAME = /great basin hall|living learning/i;
const ACADEMIC_KINDS = new Set(['university', 'college', 'school', 'hospital', 'public', 'civic', 'office']);
export function buildingClass(b) {
  if (b.kind === 'dormitory' || (b.name && DORM_NAME.test(b.name))) return CLASS.dorm;
  if (b.kind === 'apartments') return b.campus ? CLASS.dorm : CLASS.apartments;
  if (b.kind === 'hotel') return CLASS.apartments;
  if (HOUSE.has(b.kind) || b.kind === 'static_caravan') return CLASS.house;
  if (b.campus || ACADEMIC_KINDS.has(b.kind)) return CLASS.academic;
  return CLASS.other;
}

// returns [colour, floor height (0 = no windows, -1 = parking deck), wall material: 1 brick, 2 concrete, 3 sandstone/stucco, 0 plain]
function wallColor(b, P) {
  const r = hash(b.id);
  const name = (b.name || '').toLowerCase();
  const tint = (c) => { // small per-building variation so neighbours of the same palette colour do not match
    const col = new THREE.Color(c);
    col.offsetHSL((hash(b.id + 'h') - 0.5) * 0.03, (hash(b.id + 's') - 0.5) * 0.1, (hash(b.id + 'l') - 0.5) * 0.1);
    return col.getHex();
  };
  const matOf = (c) => (c === P.brick || c === P.brickDark ? 1 : c === P.concrete || c === P.concreteWarm ? 2 : c === P.sandstone || c === P.stucco ? 3 : 0);
  let c, fh;
  if (b.kind === 'parking' || name.includes('parking')) { c = P.concrete; fh = -1; }
  else if (SMALL.has(b.kind)) { c = r < 0.5 ? P.concrete : P.stucco; fh = 0; }
  else if (HOUSE.has(b.kind) || (b.kind === 'yes' && !b.campus && (b.eave - b.base) < 9)) {
    const set = [P.stucco, P.sandstone, P.trim, P.concreteWarm, 0x9aa79a, 0x8c9aa8, 0xb9a48a, P.brick];
    c = set[Math.floor(r * set.length)]; fh = 3.0;
  } else if (b.campus || ['university', 'college', 'school', 'dormitory'].includes(b.kind)) {
    c = r < 0.62 ? P.brick : r < 0.76 ? P.brickDark : r < 0.88 ? P.concreteWarm : P.sandstone; fh = 3.8;
  } else {
    const set = [P.concrete, P.concreteWarm, P.stucco, P.brick, P.sandstone];
    c = set[Math.floor(r * set.length)]; fh = 3.6;
  }
  return [tint(c), fh, matOf(c)];
}

function roofColor(b, P, wall) {
  const r = hash(b.id + 'r');
  if (b.roof === 'gabled' || b.roof === 'hipped' || b.roof === 'pyramid') {
    if (HOUSE.has(b.kind) || !b.campus) return r < 0.5 ? 0x5a5550 : r < 0.8 ? 0x6b5446 : P.roofTile;
    return r < 0.6 ? P.roofTile : P.roofMetal;
  }
  // flat roofs: membranes and gravel vary from light to dark grey
  const base = new THREE.Color(P.roofFlat);
  if (r < 0.3) base.lerp(new THREE.Color(0xe4e1da), 0.55);
  else if (r < 0.45) base.lerp(new THREE.Color(0x4a4a4c), 0.35);
  else if (r < 0.55) base.lerp(new THREE.Color(P.sandstone), 0.3);
  return base.getHex();
}

// Sutherland-Hodgman clip of polygon pts [[u,v]] by half-plane a*u + b*v >= c
function clip(pts, a, b, c) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    const dp = a * p[0] + b * p[1] - c, dq = a * q[0] + b * q[1] - c;
    if (dp >= 0) out.push(p);
    if ((dp >= 0) !== (dq >= 0)) { const t = dp / (dp - dq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out;
}

export function roofModel(b) {
  const roof = b.roof;
  if (!(roof === 'gabled' || roof === 'hipped' || roof === 'pyramid') || b.ridge == null) {
    return { h: () => b.eave, regions: null, lines: [] };
  }
  const r = b.ridge;
  const ux = Math.cos(r), uz = -Math.sin(r);
  const vx = -uz, vz = ux;
  let umin = 1e9, umax = -1e9, vmin = 1e9, vmax = -1e9;
  for (const [x, z] of b.fp) { const u = x * ux + z * uz, v = x * vx + z * vz; umin = Math.min(umin, u); umax = Math.max(umax, u); vmin = Math.min(vmin, v); vmax = Math.max(vmax, v); }
  const cu = (umin + umax) / 2, cv = (vmin + vmax) / 2, L = (umax - umin) / 2, W = (vmax - vmin) / 2;
  const toUV = (x, z) => [x * ux + z * uz - cu, x * vx + z * vz - cv];
  const fromUV = (U, V) => { const u = U + cu, v = V + cv; return [u * ux + v * vx, u * uz + v * vz]; };
  const rise = Math.max(0.5, b.top - b.eave);
  if (roof === 'gabled') {
    const s = rise / Math.max(W, 0.5);
    return {
      h: (x, z) => { const [, V] = toUV(x, z); return b.eave + s * Math.max(0, W - Math.abs(V)); },
      regions: [[[0, 1, 0]], [[0, -1, 0]]], lines: [[0, 1, 0]], toUV, fromUV,
    };
  }
  const s = rise / Math.max(Math.min(L, W), 0.5);
  const d = W - L, e = L - W;
  return {
    h: (x, z) => { const [U, V] = toUV(x, z); return b.eave + s * Math.max(0, Math.min(W - Math.abs(V), L - Math.abs(U))); },
    regions: [
      [[0, 1, 0], [-1, 1, d], [1, 1, d]],
      [[0, -1, 0], [-1, -1, d], [1, -1, d]],
      [[1, 0, 0], [1, -1, e], [1, 1, e]],
      [[-1, 0, 0], [-1, -1, e], [-1, 1, e]],
    ],
    lines: [[0, 1, 0], [1, -1, e], [1, 1, e], [-1, -1, e], [-1, 1, e]],
    toUV, fromUV,
  };
}

function polyArea(ring) { let a = 0; for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
function rng(seed) { let t = seed >>> 0; return () => { t += 0x6d2b79f5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; }
const seedOf = (str) => Math.floor(hash(str) * 4294967295);
const NO_WIN = [0, 0];

export class BuildingMeshBuilder {
  constructor(P) {
    this.P = P;
    this.pos = []; this.nrm = []; this.col = []; this.uv = []; this.win = []; this.bld = [];
    this.cls = 0; this.seed = 0; this.vOff = 0;
    this.tris = { walls: 0, parapet: 0, units: 0, entrance: 0 };
    this.part = 'walls';
  }
  // mat: wall material id for the shader (0 = roofs, units, canopies: no wall texture)
  tri(a, b, c, color, uvs, win, mat = 0) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    this.pos.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) { this.nrm.push(nx, ny, nz); this.col.push(color.r, color.g, color.b); this.win.push(win[0], win[1]); this.bld.push(this.cls, this.seed, mat); }
    this.uv.push(...(uvs || [0, 0, 0, 0, 0, 0]));
    this.tris[this.part]++;
  }
  // footprint ring wall: pts [[x,z]], each with top y from topFn, bottom y0.
  walls(ring, y0, topFn, color, winSpec, lines, model, seed = 0, mat = 0) {
    const pts = insertCreases(ring, lines, model);
    let along = seed; // per-building offset (a multiple of the window spacing) varies the lit-window pattern
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (L < 0.01) continue;
      const tp = topFn(p[0], p[1]), tq = topFn(q[0], q[1]);
      const A = [p[0], y0, p[1]], B = [q[0], y0, q[1]], Bt = [q[0], tq, q[1]], At = [p[0], tp, p[1]];
      const u0 = along, u1 = along + L;
      this.tri(A, B, Bt, color, [u0, 0, u1, 0, u1, tq - y0], winSpec, mat);
      this.tri(A, Bt, At, color, [u0, 0, u1, tq - y0, u0, tp - y0], winSpec, mat);
      along = u1;
    }
  }
  cap(ring, holes, yFn, color) {
    const contour = ring.map(([x, z]) => new THREE.Vector2(x, z));
    const hs = (holes || []).map((h) => h.map(([x, z]) => new THREE.Vector2(x, z)));
    let faces;
    try { faces = THREE.ShapeUtils.triangulateShape(contour, hs); } catch { return; }
    const all = contour.concat(...hs);
    for (const [i, j, k] of faces) {
      const a = all[i], b = all[j], c = all[k];
      let A = [a.x, yFn(a.x, a.y), a.y], B = [b.x, yFn(b.x, b.y), b.y], C = [c.x, yFn(c.x, c.y), c.y];
      // ensure upward normal
      const ny = (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]);
      if (ny < 0) { const t = B; B = C; C = t; }
      this.tri(A, B, C, color, null, NO_WIN);
    }
  }
  // quad with its normal forced to point up (+y) or along the given vector
  quad(a, b, c, d, color, win = NO_WIN, mat = 0, uvs = null, face = null) {
    const nrm = (p, q, r) => { const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2], vx = r[0] - p[0], vy = r[1] - p[1], vz = r[2] - p[2]; return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]; };
    const n = nrm(a, b, c);
    const want = face || [0, 1, 0];
    if (n[0] * want[0] + n[1] * want[1] + n[2] * want[2] < 0) { [a, b, c, d] = [d, c, b, a]; if (uvs) uvs = [uvs[6], uvs[7], uvs[4], uvs[5], uvs[2], uvs[3], uvs[0], uvs[1]]; }
    this.tri(a, b, c, color, uvs ? [uvs[0], uvs[1], uvs[2], uvs[3], uvs[4], uvs[5]] : null, win, mat);
    this.tri(a, c, d, color, uvs ? [uvs[0], uvs[1], uvs[4], uvs[5], uvs[6], uvs[7]] : null, win, mat);
  }
  // open-bottom box (top + 4 sides) rotated by rot (radians about y), centre cx,cz, from y0 up by hgt
  box(cx, cz, y0, hx, hz, hgt, rot, color, win = NO_WIN, mat = 0) {
    const c = Math.cos(rot), s = Math.sin(rot);
    const P = (lx, lz, y) => [cx + lx * c - lz * s, y, cz + lx * s + lz * c];
    const y1 = y0 + hgt;
    const b = [P(-hx, -hz, y0), P(hx, -hz, y0), P(hx, hz, y0), P(-hx, hz, y0)];
    const t = [P(-hx, -hz, y1), P(hx, -hz, y1), P(hx, hz, y1), P(-hx, hz, y1)];
    this.quad(t[0], t[1], t[2], t[3], color, win, mat);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) & 3;
      const mx = (b[i][0] + b[j][0]) / 2 - cx, mz = (b[i][2] + b[j][2]) / 2 - cz;
      this.quad(b[i], b[j], t[j], t[i], color, win, mat, null, [mx, 0, mz]);
    }
  }
  // Parapet: outer face, coping and inner face around the flat roof. Returns false when the ring is unsuitable.
  parapet(ring, y, ph, thick, wall, coping, roofC, seed) {
    const n = ring.length;
    if (n < 3 || n > 28) return false;
    const sg = polyArea(ring) >= 0 ? 1 : -1;
    const inner = [];
    for (let i = 0; i < n; i++) {
      const a = ring[(i + n - 1) % n], p = ring[i], q = ring[(i + 1) % n];
      let d1x = p[0] - a[0], d1z = p[1] - a[1], d2x = q[0] - p[0], d2z = q[1] - p[1];
      const l1 = Math.hypot(d1x, d1z) || 1, l2 = Math.hypot(d2x, d2z) || 1;
      d1x /= l1; d1z /= l1; d2x /= l2; d2z /= l2;
      const n1x = -d1z * sg, n1z = d1x * sg, n2x = -d2z * sg, n2z = d2x * sg;
      const k = 1 + n1x * n2x + n1z * n2z;
      const m = Math.min(2.2, 1 / Math.max(0.35, k)); // clamped miter
      inner.push([p[0] + (n1x + n2x) * m * thick, p[1] + (n1z + n2z) * m * thick]);
    }
    let along = seed;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const p = ring[i], q = ring[j], ip = inner[i], iq = inner[j];
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (L < 0.3) continue;
      const u0 = along, u1 = along + L; along = u1;
      const vOff = this.vOff; // wall UV v continues from the building's y0 (set by the caller)
      // outer face
      this.tri([p[0], y, p[1]], [q[0], y, q[1]], [q[0], y + ph, q[1]], wall, [u0, vOff, u1, vOff, u1, vOff + ph], NO_WIN, 0);
      this.tri([p[0], y, p[1]], [q[0], y + ph, q[1]], [p[0], y + ph, p[1]], wall, [u0, vOff, u1, vOff + ph, u0, vOff + ph], NO_WIN, 0);
      // coping (top)
      this.quad([p[0], y + ph, p[1]], [q[0], y + ph, q[1]], [iq[0], y + ph, iq[1]], [ip[0], y + ph, ip[1]], coping);
      // inner face (faces the roof)
      this.quad([ip[0], y, ip[1]], [iq[0], y, iq[1]], [iq[0], y + ph, iq[1]], [ip[0], y + ph, ip[1]], roofC, NO_WIN, 0, null, [-(q[1] - p[1]) * sg, 0, (q[0] - p[0]) * sg]); // faces the roof
    }
    return true;
  }
  addBuilding(b, opts = {}) {
    const P = this.P;
    const [wc, floorH, wmat] = wallColor(b, P);
    const wall = new THREE.Color(opts.wallColor ?? wc);
    const roofC = new THREE.Color(opts.roofColor ?? roofColor(b, P, wc));
    const y0 = b.foundationBottom ?? b.base - 1.0;
    const model = roofModel(b);
    const wallH = b.eave - b.base;
    const winSpec = wallH > 2.6 && floorH !== 0 ? [floorH, wallH] : [0, 0];
    const seed = Math.floor(hash(b.id + 'w') * 500) * 3.1;
    this.cls = opts.cls ?? buildingClass(b);
    this.seed = hash(b.id + 'q');
    const mat = opts.wallColor != null ? (opts.wallColor === P.concrete ? 2 : 0) : wmat;
    this.part = 'walls';
    this.walls(b.fp, y0, model.h, wall, winSpec, model.lines, model, seed, mat);
    for (const h of b.holes || []) this.walls(h, y0, model.h, wall, winSpec, [], model, seed, mat);
    if (!model.regions) {
      this.cap(b.fp, b.holes, () => b.eave, roofC);
    } else {
      const uvRing = b.fp.map(([x, z]) => model.toUV(x, z));
      for (const reg of model.regions) {
        let pts = uvRing;
        for (const [a, bb, c] of reg) { pts = clip(pts, a, bb, c); if (pts.length < 3) break; }
        if (pts.length < 3) continue;
        const ring = pts.map(([U, V]) => model.fromUV(U, V));
        this.cap(ring, null, model.h, roofC);
      }
      // gable/hip end faces are covered by walls following the roof line
    }
    if (opts.detail === false || model.regions) return; // detail only on flat roofs
    // ---- flat-roof detail (not houses, sheds, garages, canopies) ----
    const kindOk = !HOUSE.has(b.kind) && !SMALL.has(b.kind) && b.kind !== 'static_caravan' && b.kind !== 'parking';
    const area = Math.abs(polyArea(b.fp));
    if (kindOk && wallH >= 4.2 && area >= 110 && floorH !== -1) {
      const r = rng(seedOf(b.id + 'd'));
      const ph = 0.55 + r() * 0.5;
      const coping = new THREE.Color(0xbdb9b0);
      const roofIn = roofC.clone().multiplyScalar(0.9);
      this.part = 'parapet';
      this.vOff = wallH + 1.0;
      this.parapet(b.fp, b.eave, ph, 0.26, wall, coping, roofIn, seed);
      // rooftop units
      if (area >= 260) {
        this.part = 'units';
        const bb = b.fp.reduce((a, [x, z]) => [Math.min(a[0], x), Math.min(a[1], z), Math.max(a[2], x), Math.max(a[3], z)], [1e9, 1e9, -1e9, -1e9]);
        // dominant edge direction so units line up with the building
        let best = 0, ang = 0;
        for (let i = 0; i < b.fp.length; i++) { const p = b.fp[i], q = b.fp[(i + 1) % b.fp.length]; const L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L > best) { best = L; ang = Math.atan2(q[1] - p[1], q[0] - p[0]); } }
        const n = Math.min(6, 1 + Math.floor(area / 650));
        const placed = [];
        const metal = new THREE.Color(0xaeb2b5), dark = new THREE.Color(0x8d9094);
        const penthouse = wallH > 7 && area > 450;
        for (let k = 0; k < n; k++) {
          const kind = k === 0 && penthouse ? 'pent' : r() < 0.28 ? 'vent' : 'hvac';
          const hx = kind === 'pent' ? 1.8 + r() : kind === 'vent' ? 0.35 : 1.0 + r() * 0.9;
          const hz = kind === 'pent' ? 1.5 + r() * 0.8 : kind === 'vent' ? 0.35 : 0.7 + r() * 0.6;
          const hgt = kind === 'pent' ? 2.6 : kind === 'vent' ? 1.2 + r() : 0.9 + r() * 0.5;
          const rad = Math.hypot(hx, hz) + 1.4;
          for (let t = 0; t < 30; t++) {
            const x = bb[0] + r() * (bb[2] - bb[0]), z = bb[1] + r() * (bb[3] - bb[1]);
            if (!inside(b.fp, x, z)) continue;
            let ok = true;
            for (let a = 0; a < 8 && ok; a++) { const px = x + Math.cos(a * 0.785) * rad, pz = z + Math.sin(a * 0.785) * rad; if (!inside(b.fp, px, pz)) ok = false; }
            if (!ok) continue;
            if (b.holes && b.holes.some((h) => inside(h, x, z) || [0, 1, 2, 3].some((a) => inside(h, x + Math.cos(a * 1.57) * rad, z + Math.sin(a * 1.57) * rad)))) continue;
            if (placed.some((q) => Math.hypot(q[0] - x, q[1] - z) < rad + q[2])) continue;
            placed.push([x, z, rad]);
            this.box(x, z, b.eave, hx, hz, hgt, ang, kind === 'pent' ? wall.clone().multiplyScalar(0.95) : kind === 'vent' ? dark : metal);
            break;
          }
        }
      }
    }
    this.part = 'walls';
  }
  // door + canopy at (x, z) on a wall whose outward normal is (nx, nz); ground height gy
  entrance(x, z, nx, nz, gy, canopyColor) {
    this.part = 'entrance';
    (this.entrances || (this.entrances = [])).push({ x, z, nx, nz, gy });
    const tx = -nz, tz = nx; // along the wall
    const rot = Math.atan2(tz, tx);
    const doorW = 1.15, doorH = 2.35;
    const o = 0.05;
    const dc = new THREE.Color(0x1e2a33);
    const P = (u, v, y) => [x + tx * u + nx * v, y, z + tz * u + nz * v];
    this.quad(P(-doorW, o, gy), P(doorW, o, gy), P(doorW, o, gy + doorH), P(-doorW, o, gy + doorH), dc, [-2, 0], 0, null, [nx, 0, nz]);
    this.box(x + nx * 0.7, z + nz * 0.7, gy + 2.85, 1.8, 0.7, 0.16, rot, canopyColor);
    this.part = 'walls';
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aWin', new THREE.Float32BufferAttribute(this.win, 2));
    g.setAttribute('aBld', new THREE.Float32BufferAttribute(this.bld, 3));
    g.computeBoundingSphere();
    return g;
  }
}

function insertCreases(ring, lines, model) {
  if (!lines || !lines.length || !model.toUV) return ring;
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    out.push(p);
    const P = model.toUV(p[0], p[1]), Q = model.toUV(q[0], q[1]);
    const ts = [];
    for (const [a, b, c] of lines) {
      const dp = a * P[0] + b * P[1] - c, dq = a * Q[0] + b * Q[1] - c;
      if ((dp > 0 && dq < 0) || (dp < 0 && dq > 0)) ts.push(dp / (dp - dq));
    }
    ts.sort((x, y) => x - y);
    for (const t of ts) out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
  }
  return out;
}

export function buildingMaterial(P, nightUniform = NIGHT, hourUniform = HOUR) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.02 });
  const glass = new THREE.Color(P.glassDark);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = nightUniform;
    shader.uniforms.uHour = hourUniform;
    shader.uniforms.uGlass = { value: glass };
    shader.uniforms.uLampMap = LAMPLIGHT.map;
    shader.uniforms.uLampRect = LAMPLIGHT.rect;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aWin;\nattribute vec3 aBld;\nflat varying vec2 vWin;\nflat varying vec3 vBld;\nvarying vec2 vWallUV;\nvarying vec3 vWP;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvWin = aWin;\nvBld = aBld;\nvWallUV = uv;\nvWP = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uNight; uniform float uHour; uniform vec3 uGlass; uniform sampler2D uLampMap; uniform vec4 uLampRect; varying vec3 vWP; flat varying vec2 vWin; flat varying vec3 vBld; varying vec2 vWallUV;
float bHash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float bNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(bHash(i), bHash(i + vec2(1.0, 0.0)), f.x), mix(bHash(i + vec2(0.0, 1.0)), bHash(i + vec2(1.0, 1.0)), f.x), f.y); }
// share of windows lit by class (0 other, 1 academic, 2 dorm, 3 apartments, 4 house) at 17, 19, 21, 23, 01, 03, 05, 07 h
const float LIT[40] = float[40](
  0.30, 0.22, 0.15, 0.10, 0.07, 0.06, 0.07, 0.12,
  0.50, 0.42, 0.22, 0.07, 0.02, 0.015, 0.02, 0.10,
  0.62, 0.80, 0.86, 0.76, 0.54, 0.34, 0.26, 0.38,
  0.50, 0.64, 0.64, 0.54, 0.36, 0.20, 0.18, 0.30,
  0.42, 0.56, 0.50, 0.32, 0.12, 0.06, 0.10, 0.22);
float litShare(float cls, float hour) {
  float hh = hour < 12.0 ? hour + 24.0 : hour;
  float t = clamp((hh - 17.0) * 0.5, 0.0, 7.0);
  int i0 = int(floor(t)); int i1 = min(i0 + 1, 7);
  int c = int(cls + 0.5) * 8;
  return mix(LIT[c + i0], LIT[c + i1], fract(t));
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
float winLit = 0.0;
vec3 litTint = vec3(1.0, 0.50, 0.14);
float wallMat = vBld.z;
if (vWin.x == -2.0) {
  // entrance doors: glazed, lit at night (academic buildings keep only half of them lit in the small hours)
  diffuseColor.rgb = mix(diffuseColor.rgb, uGlass, 0.7);
  float hh = uHour < 12.0 ? uHour + 24.0 : uHour;
  float dl = (vBld.x == 1.0 && hh > 25.0 && hh < 29.5) ? step(bHash(vec2(vBld.y * 71.0, 3.0)), 0.45) : 1.0;
  winLit = dl; litTint = vec3(1.0, 0.76, 0.46);
} else if (vWin.x != 0.0) {
  float h = vWallUV.y;
  diffuseColor.rgb *= 0.78 + 0.22 * smoothstep(0.0, 3.5, h);
  float px = max(fwidth(vWallUV.x), fwidth(h));
  if (wallMat > 0.5) {
    // base course (plinth) above the terrain line (walls start 1 m under the lowest ground point)
    float bc = 1.0 - smoothstep(2.0, 2.1, h);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.66 + vec3(0.012), bc);
    diffuseColor.rgb *= 1.0 + 0.10 * (smoothstep(2.1, 2.16, h) - smoothstep(2.16, 2.26, h)); // plinth cap line
    // belt line under the eave
    float ed = (vWin.y + 1.0) - h;
    float belt = step(0.0, ed) * (1.0 - smoothstep(0.32, 0.4, ed));
    diffuseColor.rgb *= 1.0 - 0.10 * belt * step(5.0, vWin.y);
    // surface pattern, faded out when a texel is smaller than a pixel (no moire)
    if (wallMat < 1.5) {
      float course = h / 0.0762; float row = floor(course); float fy = fract(course);
      float bx = vWallUV.x / 0.215 + 0.5 * mod(row, 2.0); float fx = fract(bx);
      float fade = 1.0 - smoothstep(0.03, 0.09, px);
      float mortar = max(step(fy, 0.14), step(fx, 0.06));
      float tone = bHash(vec2(floor(bx), row)) - 0.5;
      diffuseColor.rgb *= 1.0 + fade * (tone * 0.16 - mortar * 0.20);
    } else if (wallMat < 2.5) {
      float fade = 1.0 - smoothstep(0.05, 0.14, px);
      float ux = vWallUV.x / 4.2; float jx = step(fract(ux), 0.012);
      float jy = step(fract(h / 3.1), 0.012);
      float panel = bHash(vec2(floor(ux), floor(h / 3.1))) - 0.5;
      diffuseColor.rgb *= 1.0 + fade * (panel * 0.07 - (jx + jy) * 0.12);
    } else {
      float fade = 1.0 - smoothstep(0.04, 0.12, px);
      float bx2 = vWallUV.x / 0.7 + 0.5 * mod(floor(h / 0.34), 2.0);
      float jy = step(fract(h / 0.34), 0.05), jx = step(fract(bx2), 0.025);
      diffuseColor.rgb *= 1.0 + fade * ((bHash(vec2(floor(bx2), floor(h / 0.34))) - 0.5) * 0.08 - max(jx, jy) * 0.08);
    }
  }
  if (vWin.x > 0.0) {
    float fh = vWin.x;
    float fy = (h - 1.0) / fh;
    float fl = floor(fy);
    float ty = fract(fy);
    float col = floor(vWallUV.x / 3.1);
    float tx = fract(vWallUV.x / 3.1);
    float m = step(0.2, tx) * step(tx, 0.8) * step(0.28, ty) * step(ty, 0.84) * step(0.0, fl) * step(h + 0.4, vWin.y);
    diffuseColor.rgb = mix(diffuseColor.rgb, uGlass, m * 0.88);
    // which windows are lit: clumped (a lit room, a lit floor) rather than white noise, class and hour decide the share
    float sd = vBld.y * 53.0;
    float r1 = bHash(vec2(col, fl) + sd);
    float room = bNoise(vec2(col * 0.5 + sd, fl * 0.85 + sd * 1.7));
    float r = clamp(0.5 + (mix(r1, room, 0.45) - 0.5) * 1.7, 0.0, 1.0);
    float share = litShare(vBld.x, uHour);
    float dusk = smoothstep(0.08, 0.85, uNight);
    winLit = m * step(r, share * dusk);
    // colour: mostly warm tungsten, some yellower, a few cool screens
    float tv = bHash(vec2(col, fl) * 1.7 + sd + 9.0);
    litTint = mix(vec3(1.0, 0.48, 0.12), vec3(1.0, 0.66, 0.25), smoothstep(0.35, 0.8, tv));
    litTint = mix(litTint, vec3(0.62, 0.80, 1.0), step(0.93, tv) * 0.85);
  } else {
    float fy = fract((h - 0.6) / 3.2);
    float m = step(0.35, fy) * step(fy, 0.8) * step(h + 0.8, vWin.y) * step(1.0, h);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.12, 0.12, 0.13), m * 0.85);
  }
}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += winLit * smoothstep(0.05, 0.5, uNight) * litTint * 0.42;
totalEmissiveRadiance += diffuseColor.rgb * vec3(0.045, 0.060, 0.105) * uNight; // faint sky light so shaded walls are not pitch black
if (wallMat > 0.5) {
  // lamp light spilling onto the lower walls: the ground pool, fading out with height
  vec2 luv = (vWP.xz - uLampRect.xy) / (uLampRect.zw - uLampRect.xy);
  float pool = texture2D(uLampMap, clamp(luv, 0.0, 1.0)).r;
  float fall = 1.0 - smoothstep(1.5, 7.0, vWallUV.y - 1.0);
  totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.62, 0.28) * (pool * fall * smoothstep(0.12, 0.55, uNight) * 1.1);
}`);
  };
  mat.customProgramCacheKey = () => 'unr-bldg3';
  return mat;
}

// entrance search: the footpath point nearest to a footprint edge
function buildPathIndex(world) {
  const CELL = 24, g = new Map();
  for (const r of world.roads) {
    if (!(r.kind === 'footway' || r.kind === 'path' || r.kind === 'pedestrian' || r.kind === 'cycleway') || r.tunnel || r.pts.length < 2) continue;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [x0, z0] = r.pts[i], [x1, z1] = r.pts[i + 1];
      const seg = [x0, z0, x1, z1];
      for (let ci = Math.floor(Math.min(x0, x1) / CELL); ci <= Math.floor(Math.max(x0, x1) / CELL); ci++) {
        for (let cj = Math.floor(Math.min(z0, z1) / CELL); cj <= Math.floor(Math.max(z0, z1) / CELL); cj++) {
          const k = ci + ',' + cj; let a = g.get(k); if (!a) g.set(k, a = []); a.push(seg);
        }
      }
    }
  }
  return (x, z, maxD) => {
    let best = maxD;
    const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
      const a = g.get(i + ',' + j); if (!a) continue;
      for (const [x0, z0, x1, z1] of a) {
        const dx = x1 - x0, dz = z1 - z0, L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / L2));
        const d = Math.hypot(x - (x0 + dx * t), z - (z0 + dz * t));
        if (d < best) best = d;
      }
    }
    return best;
  };
}

function addEntrance(builder, b, pathDist, ctx) {
  const wallH = b.eave - b.base;
  if (wallH < 3.8 || Math.abs(polyArea(b.fp)) < 160) return;
  const sg = polyArea(b.fp) >= 0 ? 1 : -1;
  let best = null;
  const n = b.fp.length;
  for (let i = 0; i < n; i++) {
    const p = b.fp[i], q = b.fp[(i + 1) % n];
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (L < 7) continue;
    const dx = (q[0] - p[0]) / L, dz = (q[1] - p[1]) / L;
    const nx = dz * sg, nz = -dx * sg; // outward normal
    for (const f of [0.3, 0.5, 0.7]) {
      const s = Math.max(2.2, Math.min(L - 2.2, L * f));
      const x = p[0] + dx * s, z = p[1] + dz * s;
      const ox = x + nx * 2.0, oz = z + nz * 2.0;
      if (inside(b.fp, ox, oz)) continue; // concave pocket: normal points into the building
      const d = pathDist(ox, oz, 26);
      const score = d - Math.min(L, 40) * 0.05;
      if (d < 26 && (!best || score < best.score)) best = { score, x, z, nx, nz };
    }
  }
  if (!best) return;
  const gy = Math.min(ctx.heightAt(best.x + best.nx * 0.6, best.z + best.nz * 0.6), b.base + 2.0);
  builder.entrance(best.x, best.z, best.nx, best.nz, Math.max(gy, b.base - 0.3), new THREE.Color(0xb7b3aa));
}

export function createBuildings(ctx, hidden) {
  const t0 = performance.now();
  const { world, palette: P } = ctx;
  const nightUniform = NIGHT;
  const builder = new BuildingMeshBuilder(P);
  const pathDist = buildPathIndex(world);
  for (const b of world.buildings) {
    if (hidden.has(b.id)) continue;
    builder.addBuilding(b);
    if (b.campus && b.name) addEntrance(builder, b, pathDist, ctx);
  }
  // downtown skyline (outside the box): OSM height tags, simple extrusions on the far terrain
  for (const s of world.meta.skyline || []) {
    let base = Infinity;
    for (const [x, z] of s.fp) base = Math.min(base, ctx.heightAt(x, z));
    const rec = { id: s.id, kind: 'commercial', fp: s.fp, base, eave: base + s.height, top: base + s.height, roof: 'flat', campus: false };
    builder.addBuilding(rec, { wallColor: hash(s.id) < 0.5 ? P.concrete : P.glass, detail: false });
  }
  const geo = builder.build();
  const mat = buildingMaterial(P, nightUniform, HOUR);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'buildings';
  // the clock only matters for the window schedule: refresh it twice a second from the mesh's own render hook
  let lastHour = -1e9;
  mesh.onBeforeRender = () => {
    const t = performance.now();
    if (t - lastHour > 500) { lastHour = t; HOUR.value = ctx.renoHours(); }
  };
  ctx.scene.add(mesh);
  const stats = builder.tris;
  // lamps are normally created by the engine; this makes sure they exist (idempotent) once landmarks are in the scene
  try { createLamps(ctx); } catch (e) { console.error('lamps failed', e); }
  return { mesh, nightUniform, stats, entrances: builder.entrances || [], buildMs: Math.round(performance.now() - t0) };
}
