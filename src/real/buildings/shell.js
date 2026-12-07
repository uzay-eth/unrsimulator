// Far level ("shell") for every ordinary building, merged into one mesh. Walls carry the facade layout so the shader paints
// windows, doors and bands exactly where the near level cuts them; walls are hideable per building (the near level replaces
// them). Roofs, parapets and rooftop plant are identical in both levels, so they stay in the shell and never swap.
import * as THREE from 'three';
import { roofModel as classicRoofModel } from '../../world/buildings.js';
import { L } from './layers.js';
import { MODE } from './style.js';
import { DOOR } from './layout.js';
import { polyArea, inside, rng, seedOf, bbox } from './util.js';

const PAINT = L.paint;

export function frameIndex(st) {
  if (st.frameLayer === L.metalDark) return 2;
  const t = st.frameTint;
  if (t[0] + t[1] + t[2] < 420) return 5;
  if (t[2] < t[0] - 8) return 1;
  return 0;
}

export function modeBits(st) {
  const lintel = { none: 0, stone: 1, band: 2, trim: 3 }[st.lintel] ?? 0;
  const sill = { none: 0, stone: 1, metal: 2, trim: 3 }[st.sillKind] ?? 0;
  const curtain = st.glass === L.curtain ? 1 : 0;
  return st.mode + 16 * lintel + 64 * sill + 256 * curtain;
}

const doorAttr = (d) => (d && d.kind >= 0 ? [Math.round(d.u * 100), Math.round(d.w * 100), Math.round(d.y * 100), d.kind * 1000 + Math.round(d.h * 100)] : [0, 0, 0, -1]);

// set the geometry collector's facade state for edge e
export function setFacade(g, b, e, st, modeAdd = 0) {
  const wallH = b.eave - b.base;
  const ch = st.cornice ? st.cornice.h : 0;
  const cTop = st.cornice ? wallH - (st.cornice.metal ? 0 : st.parapet) : 0;
  g.fac = {
    px: e.p[0], pz: e.p[1], tx: e.tx, tz: e.tz, base: b.base, u0: e.u0, bw: e.bw,
    f1: [Math.round(e.ww * 100), e.nb, Math.round(st.gh * 100), Math.round(st.sh * 100)],
    f2: [0, Math.round(st.sill * 100), Math.round(st.head * 100), Math.round(st.topY * 100)],
    f3: [e.seed, Math.round(st.plinth * 100) + 1000 * frameIndex(st), Math.round((e.doors.length ? 0 : st.skip || 0) * 100) + 128 * (st.belt ? 1 : 0) + 256 * Math.round(ch / 0.05), Math.round(cTop * 100)],
    d4: doorAttr(e.doors[0]), d5: doorAttr(e.doors[1]),
  };
  g.mode = modeBits(st) + modeAdd;
  g.layers = [st.wall, st.trim, st.base, st.frameLayer];
  g.color = [st.wallTint[0], st.wallTint[1], st.wallTint[2], Math.round(st.wear * 255)];
}

// the roof the building shows: the data's lidar form; houses whose lidar fit is flat get a low hip roof whose ridge is the
// data's roof height (Reno houses are pitched; the footprint, the top height and the collider stay as the data has them)
export function roofFor(b, st, lite = false) {
  if (st.gableRoof && b.roof === 'flat' && b.fp.length <= 10 && !b.holes) {
    const wallH = b.eave - b.base;
    const area = Math.abs(polyArea(b.fp));
    if (wallH >= 3.4 && area < (st.arch === 'house' ? 600 : 1400)) {
      let best = 0, ang = 0;
      for (let i = 0; i < b.fp.length; i++) { const p = b.fp[i], q = b.fp[(i + 1) % b.fp.length]; const Lr = Math.hypot(q[0] - p[0], q[1] - p[1]); if (Lr > best) { best = Lr; ang = Math.atan2(q[1] - p[1], q[0] - p[0]); } }
      const minHalf = Math.sqrt(area) * 0.45;
      const top = Math.max(b.top, b.eave);
      const rise = Math.min(2.2, Math.max(0.9, minHalf * 0.42), wallH - 2.5);
      if (rise >= 0.6) {
        const form = hashForm(b.id);
        // ridge direction follows the longest edge (the lidar ridge angle convention: u = (cos r, -sin r))
        const rb = { ...b, roof: form, eave: top - rise, top, ridge: -ang };
        return { model: classicRoofModel(rb), eave: rb.eave, top, synthetic: true, form };
      }
    }
  }
  // complex house footprints whose lidar fit is flat: a pitched skirt from a lower eave up to a flat top at the data height
  if (!lite && st.gableRoof && b.roof === 'flat' && !b.holes && (st.arch === 'house' || st.arch === 'apartment')) {
    const wallH = b.eave - b.base;
    const rise = Math.min(1.6, wallH - 2.6);
    if (rise >= 0.6 && b.fp.length <= 40) {
      const eave = b.eave - rise;
      return { model: { h: () => eave, regions: null, lines: [] }, eave, top: b.eave, synthetic: true, form: 'skirt', skirt: { rise, inset: Math.min(1.8, rise / 0.5) } };
    }
  }
  const m = classicRoofModel(b);
  return { model: m, eave: b.eave, top: b.top, synthetic: false, form: m.regions ? b.roof : 'flat' };
}
function hashForm(id) { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0; return (h & 3) === 0 ? 'gabled' : 'hipped'; }

// split ring edges where roof crease lines cross them (gable ends, hips), so wall tops follow the roof
export function creasePoints(p, q, model) {
  if (!model.lines || !model.toUV) return [];
  const P = model.toUV(p[0], p[1]), Q = model.toUV(q[0], q[1]);
  const ts = [];
  for (const [a, bb, c] of model.lines) {
    const dp = a * P[0] + bb * P[1] - c, dq = a * Q[0] + bb * Q[1] - c;
    if ((dp > 0 && dq < 0) || (dp < 0 && dq > 0)) ts.push(dp / (dp - dq));
  }
  return ts.sort((x, y) => x - y);
}

// wall face of edge e from y0 up to the roof line; holes are cut by the near level, not here
export function wallFace(g, e, y0, topAt) {
  const ts = [0, ...creasePoints(e.p, e.q, e.model), 1];
  for (let k = 0; k < ts.length - 1; k++) {
    const a = ts[k], c = ts[k + 1];
    const ax = e.p[0] + (e.q[0] - e.p[0]) * a, az = e.p[1] + (e.q[1] - e.p[1]) * a;
    const cx = e.p[0] + (e.q[0] - e.p[0]) * c, cz = e.p[1] + (e.q[1] - e.p[1]) * c;
    g.quad([ax, y0, az], [cx, y0, cz], [cx, topAt(cx, cz), cz], [ax, topAt(ax, az), az], [e.nx, 0, e.nz]);
  }
}

function capPolygon(g, ring, holes, yFn, n = [0, 1, 0]) {
  const contour = ring.map(([x, z]) => new THREE.Vector2(x, z));
  const hs = (holes || []).map((h) => h.map(([x, z]) => new THREE.Vector2(x, z)));
  let faces;
  try { faces = THREE.ShapeUtils.triangulateShape(contour, hs); } catch { return; }
  const all = contour.concat(...hs);
  for (const [i, j, k] of faces) {
    const a = all[i], b = all[j], c = all[k];
    const A = [a.x, yFn(a.x, a.y), a.y], B = [b.x, yFn(b.x, b.y), b.y], C = [c.x, yFn(c.x, c.y), c.y];
    let nn = n;
    if (!n || n === 'auto') {
      const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const l = Math.hypot(nx, ny, nz) || 1; nn = [nx / l, ny / l, nz / l];
    }
    g.tri(A, B, C, nn);
  }
}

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

// inner offset ring (for parapets): miter-clamped
export function insetRing(ring, d) {
  const n = ring.length;
  const sg = polyArea(ring) >= 0 ? 1 : -1;
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = ring[(i + n - 1) % n], p = ring[i], q = ring[(i + 1) % n];
    let d1x = p[0] - a[0], d1z = p[1] - a[1], d2x = q[0] - p[0], d2z = q[1] - p[1];
    const l1 = Math.hypot(d1x, d1z) || 1, l2 = Math.hypot(d2x, d2z) || 1;
    d1x /= l1; d1z /= l1; d2x /= l2; d2z /= l2;
    const n1x = -d1z * sg, n1z = d1x * sg, n2x = -d2z * sg, n2z = d2x * sg;
    const k = 1 + n1x * n2x + n1z * n2z;
    const m = Math.min(2.2, 1 / Math.max(0.35, k));
    out.push([p[0] + (n1x + n2x) * m * d, p[1] + (n1z + n2z) * m * d]);
  }
  return out;
}

// roof (persistent: identical in both levels)
export function addRoof(g, b, st, roof, lite = false) {
  const wallH = b.eave - b.base;
  const roofTint = st.roofTint;
  if (roof.skirt) {
    // sloped band from the eave line up to an inset ring, flat cap at the top
    g.plain(st.roof, roofTint);
    // shrink the inset until the inner ring is a sane polygon (narrow wings of complex footprints)
    const A0 = polyArea(b.fp);
    let inset = roof.skirt.inset, inner = insetRing(b.fp, inset);
    while (inset > 0.3 && !(polyArea(inner) / A0 > 0.3)) { inset *= 0.6; inner = insetRing(b.fp, inset); }
    for (let i = 0; i < b.fp.length; i++) {
      const j = (i + 1) % b.fp.length;
      const p = b.fp[i], q = b.fp[j], ip = inner[i], iq = inner[j];
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.05) continue;
      const A = [p[0], roof.eave, p[1]], B = [q[0], roof.eave, q[1]], C = [iq[0], roof.top, iq[1]], D = [ip[0], roof.top, ip[1]];
      const ux = B[0] - A[0], uz = B[2] - A[2], vx = D[0] - A[0], vy = D[1] - A[1], vz = D[2] - A[2];
      let nx = -uz * vy, ny = uz * vx - ux * vz, nz = ux * vy; if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const l = Math.hypot(nx, ny, nz) || 1;
      g.quad(A, B, C, D, [nx / l, ny / l, nz / l]);
    }
    capPolygon(g, inner, null, () => roof.top);
    return roof.top;
  }
  if (!roof.model.regions) {
    const ph = st.parapet > 0 && wallH > 3 ? st.parapet : 0;
    const deck = b.eave - ph;
    g.plain(st.roof, roofTint);
    capPolygon(g, b.fp, b.holes, () => deck);
    if (ph > 0 && b.fp.length >= 3 && b.fp.length <= 64 && !(lite && Math.abs(polyArea(b.fp)) < 900)) {
      // parapet inside face and coping (the outside face is the wall itself)
      const rings = [b.fp, ...(b.holes || [])];
      for (const ring of rings) {
        const inner = insetRing(ring, 0.28 * (ring === b.fp ? 1 : -1));
        for (let i = 0; i < ring.length; i++) {
          const j = (i + 1) % ring.length;
          const p = ring[i], q = ring[j], ip = inner[i], iq = inner[j];
          if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.2) continue;
          g.plain(st.wall === L.stucco || st.wall === L.siding ? st.wall : st.cornice?.metal ? L.metalPanel : st.wall, st.wall === L.stucco ? st.wallTint : [235, 235, 235]);
          const mx = (ip[0] + iq[0]) / 2, mz = (ip[1] + iq[1]) / 2, ox = (p[0] + q[0]) / 2 - mx, oz = (p[1] + q[1]) / 2 - mz;
          const ol = Math.hypot(ox, oz) || 1;
          if (!lite) g.quad([ip[0], deck, ip[1]], [iq[0], deck, iq[1]], [iq[0], b.eave, iq[1]], [ip[0], b.eave, ip[1]], [-ox / ol, 0, -oz / ol]);
          g.plain(st.cornice?.metal ? L.metalPanel : st.trim === L.metalDark ? L.metalDark : L.castStone, [240, 238, 232]);
          g.quad([p[0], b.eave, p[1]], [q[0], b.eave, q[1]], [iq[0], b.eave, iq[1]], [ip[0], b.eave, ip[1]], [0, 1, 0]);
        }
      }
    }
    return deck;
  }
  g.plain(st.roof, roofTint);
  const model = roof.model;
  const uvRing = b.fp.map(([x, z]) => model.toUV(x, z));
  for (const reg of model.regions) {
    let pts = uvRing;
    for (const [a, bb, c] of reg) { pts = clip(pts, a, bb, c); if (pts.length < 3) break; }
    if (pts.length < 3) continue;
    const ring = pts.map(([U, V]) => model.fromUV(U, V));
    capPolygon(g, ring, null, model.h, 'auto');
  }
  return roof.eave;
}

// rooftop plant on flat roofs (persistent): HVAC units, exhaust stacks, vents, a stair/elevator penthouse
export function addRoofUnits(g, b, st, deck, lite = false) {
  const area = Math.abs(polyArea(b.fp));
  const wallH = b.eave - b.base;
  if (!st.units || area < 180 || wallH < 4) return;
  const r = rng(seedOf(b.id + 'u'));
  const bb = bbox(b.fp);
  let best = 0, ang = 0;
  for (let i = 0; i < b.fp.length; i++) { const p = b.fp[i], q = b.fp[(i + 1) % b.fp.length]; const Lr = Math.hypot(q[0] - p[0], q[1] - p[1]); if (Lr > best) { best = Lr; ang = Math.atan2(q[1] - p[1], q[0] - p[0]); } }
  const tx = Math.cos(ang), tz = Math.sin(ang);
  const n = lite ? (area > 2500 ? 1 : 0) : Math.min(14, Math.max(1, Math.round((area / 500) * st.units)));
  const placed = [];
  const penthouse = wallH > 8 && area > 450;
  const fits = (x, z, rad) => {
    if (!inside(b.fp, x, z)) return false;
    for (let a = 0; a < 8; a++) { const px = x + Math.cos(a * 0.785) * rad, pz = z + Math.sin(a * 0.785) * rad; if (!inside(b.fp, px, pz)) return false; }
    if (b.holes && b.holes.some((h) => inside(h, x, z) || [0, 1, 2, 3, 4, 5, 6, 7].some((a) => inside(h, x + Math.cos(a * 0.785) * rad, z + Math.sin(a * 0.785) * rad)))) return false;
    return !placed.some((q) => Math.hypot(q[0] - x, q[1] - z) < rad + q[2]);
  };
  for (let k = 0; k < n; k++) {
    const kind = k === 0 && penthouse ? 'pent' : st.arch === 'lab' && r() < 0.35 ? 'stack' : r() < 0.25 ? 'vent' : 'hvac';
    const hx = kind === 'pent' ? 2.0 + r() * 1.2 : kind === 'hvac' ? 1.1 + r() * 1.3 : 0.3;
    const hz = kind === 'pent' ? 1.6 + r() * 0.8 : kind === 'hvac' ? 0.8 + r() * 0.6 : 0.3;
    const hgt = kind === 'pent' ? 3.0 : kind === 'hvac' ? 1.0 + r() * 0.7 : kind === 'stack' ? 2.5 + r() * 2.5 : 0.7 + r() * 0.5;
    const rad = Math.hypot(hx, hz) + 1.2;
    for (let t = 0; t < 30; t++) {
      const x = bb[0] + r() * (bb[2] - bb[0]), z = bb[1] + r() * (bb[3] - bb[1]);
      if (!fits(x, z, rad)) continue;
      placed.push([x, z, rad]);
      if (kind === 'pent') {
        g.plain(st.wall, st.wallTint, Math.round(st.wear * 255));
        g.box(x, deck, z, tx, tz, hx, hz, hgt);
        if (!lite) {
          g.plain(L.metalPanel, [230, 230, 230]);
          g.box(x, deck + hgt, z, tx, tz, hx + 0.12, hz + 0.12, 0.25);
          g.plain(L.metalDark, [255, 255, 255]);
          g.box(x + (-tz) * (hz + 0.02), deck, z + tx * (hz + 0.02), tx, tz, 0.5, 0.03, 2.1); // door
        }
      } else if (kind === 'hvac') {
        g.plain(L.metalPanel, r() < 0.5 ? [236, 236, 232] : [214, 218, 214]);
        if (!lite) g.box(x, deck, z, tx, tz, hx, hz, 0.15); // curb
        g.box(x, deck + 0.15, z, tx, tz, hx * 0.96, hz * 0.96, hgt);
        g.plain(L.metalDark, [200, 200, 200]);
        if (!lite) g.cyl(x + tx * hx * 0.45, deck + 0.15 + hgt, z + tz * hx * 0.45, Math.min(hz, hx) * 0.38, 0.12, 8); // fan shroud
      } else if (kind === 'stack') {
        g.plain(L.metalPanel, [220, 222, 224]);
        g.cyl(x, deck, z, 0.28 + r() * 0.15, hgt, 10);
      } else {
        g.plain(L.metalPanel, [200, 202, 204]);
        g.cyl(x, deck, z, 0.22, hgt, 8);
        g.cyl(x, deck + hgt, z, 0.34, 0.08, 8);
      }
      break;
    }
  }
}

// parking roof decks: their parked cars are the instanced car layer (src/real/cars), not part of this mesh

export function addShell(g, b, idx, st, plan, roof, opts = {}) {
  const lite = !!opts.lite;
  const y0 = b.foundationBottom ?? b.base - 1.0;
  // walls (hideable): the building's index lets the near level switch them off
  g.bld = [idx, st.cls];
  const topAt = (x, z) => roof.model.h(x, z);
  for (const e of plan) {
    e.model = roof.model;
    setFacade(g, b, e, st, 0);
    wallFace(g, e, y0, topAt);
  }
  // roof, parapet and plant are persistent
  g.bld = [-1, st.cls];
  g.fac = null;
  const deck = addRoof(g, b, st, roof, lite);
  if (!lite && (st.arch === 'house' || st.arch === 'apartment') && (roof.model.regions || roof.skirt)) addHouseRoofKit(g, b, st, roof);
  if (!roof.model.regions && !roof.skirt) {
    if (st.arch !== 'parking') addRoofUnits(g, b, st, deck, lite);
  }
}

// Reno roofs: an evaporative (swamp) cooler on many houses, a chimney on some older ones (persistent, desktop tiers)
function addHouseRoofKit(g, b, st, roof) {
  const r = rng(seedOf(b.id + 'kit'));
  const bb = bbox(b.fp);
  const cx = (bb[0] + bb[2]) / 2, cz = (bb[1] + bb[3]) / 2;
  let best = 0, ang = 0;
  for (let i = 0; i < b.fp.length; i++) { const p = b.fp[i], q = b.fp[(i + 1) % b.fp.length]; const Lr = Math.hypot(q[0] - p[0], q[1] - p[1]); if (Lr > best) { best = Lr; ang = Math.atan2(q[1] - p[1], q[0] - p[0]); } }
  const tx = Math.cos(ang), tz = Math.sin(ang);
  if (r() < 0.45) {
    const off = (r() - 0.5) * Math.min(4, best * 0.3);
    const x = cx + tx * off + (-tz) * 0.8, z = cz + tz * off + tx * 0.8;
    if (inside(b.fp, x, z)) {
      const y = (roof.skirt ? roof.top : roof.model.h(x, z)) - 0.25;
      g.plain(L.metalPanel, [226, 224, 214]);
      g.box(x, y, z, tx, tz, 0.55, 0.55, 1.05);
      g.plain(L.metalDark, [190, 190, 190]);
      g.box(x + (-tz) * 0.56, y + 0.35, z + tx * 0.56, tx, tz, 0.4, 0.02, 0.5); // louvre panel
    }
  }
  if (r() < 0.3) {
    const s = r() < 0.5 ? 1 : -1;
    const x = cx + tx * s * best * 0.32, z = cz + tz * s * best * 0.32;
    if (inside(b.fp, x, z)) {
      const y = (roof.skirt ? roof.top : roof.model.h(x, z)) - 0.4;
      g.plain(r() < 0.6 ? L.brick : L.stucco, r() < 0.6 ? [240, 236, 232] : st.wallTint);
      g.box(x, y, z, tx, tz, 0.38, 0.32, Math.max(1.2, roof.top - y + 0.6));
    }
  }
}
