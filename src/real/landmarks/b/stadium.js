// Mackay Stadium (1966, rebuilt 2016), real look. Reference sheet: board T3b.md "Stadium". No Commons photo of the
// bowl is in refs/ (athletics/ is empty): built from the classic layout, which the hunt's traces are calibrated on.
// Every classic collider is kept and drawn as the solid it stands for (steps, concourses, walls, press box, board),
// so what you walk on is what you see; seats, turf, markings, goal posts and light towers are added on top.
import * as THREE from 'three';
import { Kit, edgeFrame } from './kit.js';
import { classicColliders } from './parts.js';

export function buildStadium(ctx, resolve, classic) {
  const rec = classicColliders(ctx, classic);
  if (!rec.length || rec[0].type !== 'box') return null;
  const kit = new Kit('mackay-stadium');
  const ap = rec[0];
  const rot = ap.rot || 0, c = Math.cos(rot), s = Math.sin(rot);
  const ux = [c, -s], uz = [s, c]; // local x (across the field), local z (along it)
  const fieldY = ap.y1;
  const toW = (lx, lz) => [ap.x + lx * ux[0] + lz * uz[0], ap.z + lx * ux[1] + lz * uz[1]];
  const toL = (x, z) => [(x - ap.x) * ux[0] + (z - ap.z) * ux[1], (x - ap.x) * uz[0] + (z - ap.z) * uz[1]];
  const apW = ap.w - 2.4, apL = ap.d - 2.4;
  const box = (mat, lx, ly, lz, w, h, d, skip = '') => { const [x, z] = toW(lx, lz); kit.box(mat, x, ly, z, w, h, d, rot, skip); };
  const seatKit = new Kit('mackay-stadium-seats');
  const seat = (mat, lx, ly, lz, w, h, d, skip = '') => { const [x, z] = toW(lx, lz); seatKit.box(mat, x, ly, z, w, h, d, rot, skip); };

  // ---------- field: turf with mowing bands, end zones, lines, goal posts ----------
  const fW = apW - 6, fL = apL - 12, ez = fL / 12, play = fL - 2 * ez;
  box('concrete', 0, fieldY - 1.9, 0, apW + 2.4, 3.8, apL + 2.4, 't');
  const bands = 12;
  for (let i = 0; i < bands; i++) {
    const z0 = -apL / 2 + (apL * i) / bands;
    box(i % 2 ? 'turf_field' : 'turf_field', 0, fieldY - 0.02, z0 + apL / bands / 2, apW + 2.4, 0.04, apL / bands, 'b');
  }
  const Y = fieldY + 0.012;
  const flat = (mat, lx0, lx1, lz0, lz1, y = Y) => {
    const a = toW(lx0, lz0), b = toW(lx1, lz0), cc = toW(lx1, lz1), d = toW(lx0, lz1);
    kit.quad(mat, [a[0], y, a[1]], [b[0], y, b[1]], [cc[0], y, cc[1]], [d[0], y, d[1]], [0, 1, 0]);
  };
  for (const sgn of [-1, 1]) flat('paint_blue', -fW / 2, fW / 2, sgn > 0 ? play / 2 : -fL / 2, sgn > 0 ? fL / 2 : -play / 2, Y - 0.004);
  const LW = 0.16;
  flat('line_white', -fW / 2 - LW, -fW / 2, -fL / 2, fL / 2); flat('line_white', fW / 2, fW / 2 + LW, -fL / 2, fL / 2);
  for (const z of [-fL / 2, fL / 2]) flat('line_white', -fW / 2, fW / 2, z - LW / 2, z + LW / 2);
  for (let k = 0; k <= 20; k++) {
    const z = -play / 2 + (play * k) / 20;
    flat('line_white', -fW / 2, fW / 2, z - LW / 2, z + LW / 2);
  }
  for (const z of [-play / 2 + 1.8, play / 2 - 1.8]) flat('line_white', -0.4, 0.4, z - 0.08, z + 0.08); // try marks
  for (const sgn of [-1, 1]) {
    const gz = sgn * (fL / 2 + 0.3);
    box('goal_yellow', 0, fieldY + 1.6, gz + sgn * 1.2, 0.22, 3.2, 0.22);
    box('goal_yellow', 0, fieldY + 3.1, gz + sgn * 0.6, 0.18, 0.18, 1.3);
    box('goal_yellow', 0, fieldY + 3.1, gz, 5.64, 0.18, 0.18);
    for (const x of [-2.82, 2.82]) box('goal_yellow', x, fieldY + 3.1 + 3.05, gz, 0.12, 6.1, 0.12);
  }

  // ---------- the classic solids, drawn as what they are ----------
  const sideRows = [], ezRows = [];
  for (let i = 1; i < rec.length; i++) {
    const r = rec[i];
    if (r.type !== 'box') continue;
    const h = r.y1 - r.y0, lo = Math.max(r.w, r.d), sh = Math.min(r.w, r.d);
    const [lx, lz] = toL(r.x, r.z);
    const cy = (r.y0 + r.y1) / 2;
    if (lo > 30 && sh < 1.0 && h > 1.5) { sideRows.push({ r, lx, lz }); box('concrete_precast', lx, cy, lz, r.w, h, r.d); continue; }
    if (lo > 30 && sh > 1.2 && sh < 2 && h > 1.5) { ezRows.push({ r, lx, lz }); box('concrete_precast', lx, cy, lz, r.w, h, r.d); continue; }
    if (lo > 30 && sh > 2 && sh < 4) {
      box('concrete', lx, cy, lz, r.w, h, r.d);
      // precast fins and floor reveals on the stand's outer face
      const out = Math.sign(lx) || 1, n = Math.round(r.d / 6.5);
      for (let q = 0; q <= n; q++) box('concrete_precast', lx + out * (r.w / 2 + 0.25), cy, lz - r.d / 2 + (r.d * q) / n, 0.5, h, 0.7, 'b');
      for (let yy = r.y0 + 4.2; yy < r.y1 - 1; yy += 4.2) box('concrete_precast', lx + out * (r.w / 2 + 0.08), yy, lz, 0.16, 0.35, r.d, '');
      // the stadium's plain name on the outer fascia of each side stand
      { const [ax, az] = toW(lx + out * (r.w / 2 + 0.55), lz - out * 14); const SF = edgeFrame({ a: [ax, az], L: 28, dx: uz[0] * out, dz: uz[1] * out, nx: ux[0] * out, nz: ux[1] * out });
        kit.sign(SF, 0, 28, r.y1 - 3.2, r.y1 - 1.0, ['MACKAY STADIUM'], { color: '#e9edf2', shadow: 'rgba(0,0,0,0.4)', serif: false, weight: 700, w: 0.05 }); }
      continue;
    }
    if (lo > 30 && sh > 6) { pressBox(lx, lz, r); continue; }
    if (h > 8 && sh > 2.5 && lo < 20) { videoBoard(lx, lz, r); continue; }
    if (sh <= 0.55 && h < 3 && r.y0 < fieldY + 0.5) { box('paint_blue', lx, cy, lz, r.w, h, r.d); continue; } // padded field wall
    if (sh <= 0.5 && h < 1.5) { box('concrete', lx, cy, lz, r.w, h, r.d); railing(lx, lz, r); continue; } // parapets
    box('concrete', lx, cy, lz, r.w, h, r.d);
  }

  // seats: blue chairs on the press-box side, aluminium bleachers opposite and in the end zones; aisles kept clear
  const pbSide = Math.sign(rec.filter((r) => Math.min(r.w, r.d) > 6 && Math.max(r.w, r.d) > 30).map((r) => toL(r.x, r.z)[0])[0] || -1);
  // the top row of each stand is level with its concourse (a walkway, where finds lie): no seats on it
  const topOf = new Map();
  for (const { r, lx } of sideRows) { const sd = Math.sign(lx); topOf.set(sd, Math.max(topOf.get(sd) ?? -1e9, r.y1)); }
  for (const { r, lx, lz } of sideRows) {
    const side = Math.sign(lx) || 1;
    if (r.y1 >= topOf.get(side) - 0.5) continue; // top two rows: the walkway edge
    const back = side; // rows rise away from the field
    const L = r.d, aisles = [];
    for (let a = -3; a <= 3; a++) aisles.push(a * (L * 0.14));
    const segs = []; let z0 = -L / 2 + 0.3;
    for (const a of aisles) { segs.push([z0, a - 1.3]); z0 = a + 1.3; }
    segs.push([z0, L / 2 - 0.3]);
    const chairs = side === pbSide;
    for (const [a, b] of segs) {
      if (b - a < 0.5) continue;
      const zc = lz + (a + b) / 2, len = b - a;
      if (chairs) {
        seat('seat_blue', lx + back * 0.02, r.y1 + 0.22, zc, 0.42, 0.06, len, '');
        seat('seat_blue', lx + back * 0.24, r.y1 + 0.42, zc, 0.06, 0.46, len, '');
        seat('metal_dark', lx - back * 0.1, r.y1 + 0.1, zc, 0.06, 0.2, len, 't');
      } else {
        seat('seat_silver', lx + back * 0.05, r.y1 + 0.44, zc, 0.3, 0.05, len, '');
        seat('metal_panel', lx + back * 0.05, r.y1 + 0.2, zc, 0.04, 0.4, len, 't'); // low-contrast legs: no zebra at distance
      }
    }
  }
  for (const { r, lx, lz } of ezRows) {
    const back = Math.sign(lz) || 1;
    seat('seat_silver', lx, r.y1 + 0.44, lz + back * 0.1, r.w - 0.6, 0.05, 0.3, '');
    seat('metal_panel', lx, r.y1 + 0.2, lz + back * 0.1, r.w - 0.6, 0.4, 0.04, 't');
  }

  // ---------- raker walls closing the stepped ends of the side stands (a sloped concrete side wall with a coping)
  for (const sd of [-1, 1]) {
    const rows = sideRows.filter(({ lx }) => Math.sign(lx) === sd).sort((p, q) => Math.abs(p.lx) - Math.abs(q.lx));
    if (rows.length < 3) continue;
    const first = rows[0], last = rows[rows.length - 1];
    const xIn = first.lx - sd * 0.45, xOut = last.lx + sd * 0.45 + sd * 2.9; // through the concourse
    const L = first.r.d;
    for (const ez of [-1, 1]) {
      const lz = first.lz + ez * (L / 2 + 0.2);
      const pt = (lx, y) => { const [x, z] = toW(lx, lz); return [x, y, z]; };
      const n = [uz[0] * ez, 0, uz[1] * ez];
      const yTopIn = first.r.y1 + 1.0, yTopOut = last.r.y1 + 1.1, yb = fieldY - 1.5;
      kit.quad('concrete', pt(xIn, yb), pt(xOut, yb), pt(xOut, yTopOut), pt(xIn, yTopIn), n);
      // coping along the rake
      const [ax, az] = toW(xIn, lz), [bx, bz] = toW(xOut, lz);
      const cl = Math.hypot(bx - ax, bz - az);
      const RF = edgeFrame({ a: [ax, az], L: cl, dx: (bx - ax) / cl, dz: (bz - az) / cl, nx: n[0], nz: n[2] });
      for (let q = 0; q < 12; q++) {
        const u0 = (cl * q) / 12, u1 = (cl * (q + 1)) / 12;
        const y0 = yTopIn + ((yTopOut - yTopIn) * q) / 12, y1 = yTopIn + ((yTopOut - yTopIn) * (q + 1)) / 12;
        kit.quad('concrete_precast', RF.P(u0, y0, 0.25), RF.P(u1, y1, 0.25), RF.P(u1, y1 + 0.3, 0.25), RF.P(u0, y0 + 0.3, 0.25), n);
        kit.quad('concrete_precast', RF.P(u0, y0 + 0.3, 0.25), RF.P(u1, y1 + 0.3, 0.25), RF.P(u1, y1 + 0.3, -0.35), RF.P(u0, y0 + 0.3, -0.35), [0, 1, 0]);
      }
      kit.railing('metal_dark', RF, 0.5, cl - 0.5, (u) => yTopIn + 0.3 + ((yTopOut - yTopIn) * u) / cl, -0.05, 1.0, 2.2);
    }
  }

  // ---------- light towers at the four corners behind the side stands ----------
  const outer = sideRows.reduce((m, { lx }) => Math.max(m, Math.abs(lx)), 0) + 4.5;
  const towerTop = fieldY + 38;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const lx = sx * outer, lz = sz * fL * 0.42;
    const [x, z] = toW(lx, lz);
    const g = ctx.heightAt(x, z);
    kit.cylinder('metal_panel', x, z, 0.55, g - 0.5, towerTop - 2, 14, '', 0.32);
    // lamp head facing the field centre: steel frame and a 4 x 6 grid of floodlights
    const face = -sx;
    box('metal_dark', lx, towerTop, lz, 0.4, 4.2, 7.2);
    for (let a = 0; a < 4; a++) for (let b2 = 0; b2 < 6; b2++) {
      box('metal_panel', lx + face * 0.45, towerTop - 1.6 + a * 1.05, lz - 2.9 + b2 * 1.16, 0.5, 0.75, 0.9);
      box('emissive_lamp', lx + face * 0.71, towerTop - 1.6 + a * 1.05, lz - 2.9 + b2 * 1.16, 0.02, 0.6, 0.75, 'k');
    }
    box('metal_dark', lx - face * 0.6, towerTop - 2.5, lz, 0.25, 1.0, 1.0);
  }

  function pressBox(lx, lz, r) {
    const h = r.y1 - r.y0;
    const toField = -Math.sign(lx) || 1; // +1: field is at +x local
    const W = Math.min(r.w, r.d), L = Math.max(r.w, r.d);
    const y0 = r.y0, y1 = r.y1;
    // body (its field face is the glazed facade below) and a deep roof plate
    box('metal_panel', lx, (y0 + y1) / 2, lz, W, h, L, 'b' + (toField > 0 ? 'r' : 'l'));
    box('metal_panel', lx + toField * 0.6, y1 + 0.25, lz, W + 2.4, 0.5, L + 1.0);
    // two glazed levels on the field side, mullions every 1.8 m, a sunshade lip over each
    const [ax, az] = toW(lx + toField * (W / 2), lz - L / 2);
    const F = edgeFrame({ a: [ax, az], L, dx: uz[0], dz: uz[1], nx: toField * ux[0], nz: toField * ux[1] });
    const bandsY = [[y0 + 1.2, y0 + h * 0.45], [y0 + h * 0.55, y1 - 1.0]];
    kit.punched(F, { y0, y1, zones: [{ to: 1e9, mat: 'metal_panel' }], cols: [[0.5, L - 0.5]], rows: bandsY, depth: 0.35,
      fill: (FF, c0, c1, r0, r1, d) => kit.glazing(FF, c0, c1, r0, r1, d, { glass: 'glass_curtain', frame: 'metal_dark', mullU: 1.8, fw: 0.08 }) });
    for (const [, g1] of bandsY) kit.obox('metal_panel', F, 0, L, g1 + 0.05, g1 + 0.2, 0, 1.2, '');
  }

  function videoBoard(lx, lz, r) {
    const toField = -Math.sign(lz) || 1;
    const W = Math.max(r.w, r.d), D = Math.min(r.w, r.d);
    const top = r.y1, cabY0 = top - Math.min(9, (r.y1 - r.y0) * 0.45);
    box('metal_dark', lx, (cabY0 + top) / 2, lz, W, top - cabY0, D);
    box('rubber_dark', lx, (cabY0 + top) / 2 + 0.2, lz + toField * (D / 2 + 0.03), W - 0.8, top - cabY0 - 1.2, 0.06);
    for (const sx of [-0.32, 0.32]) box('metal_panel', lx + sx * W, (r.y0 + cabY0) / 2, lz, 0.8, cabY0 - r.y0, 0.8);
  }

  function railing(lx, lz, r) {
    const along = r.d > r.w ? 'z' : 'x';
    const L = Math.max(r.w, r.d);
    if (along === 'z') box('metal_dark', lx, r.y1 + 0.5, lz, 0.06, 0.06, L);
    else box('metal_dark', lx, r.y1 + 0.5, lz, L, 0.06, 0.06);
  }

  const group = kit.build(resolve);
  // seats: full detail up close, gone past 230 m from the field centre where the treads alone read as stands
  const seats = seatKit.build(resolve);
  const lod = new THREE.LOD();
  lod.position.set(ap.x, fieldY, ap.z);
  for (const m of seats.children) { m.geometry.translate(-ap.x, -fieldY, -ap.z); m.geometry.computeBoundingSphere(); }
  seats.position.set(0, 0, 0);
  lod.addLevel(seats, 0); lod.addLevel(new THREE.Object3D(), 230);
  lod.name = 'mackay-stadium:seats-lod';
  group.add(lod);
  group.userData.triangles += seatKit.tris;
  return group;
}
