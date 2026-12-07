// Shared parts for T3b's modern landmarks: window rhythm, brick facades, parapets, footprint parts, classic colliders.
import { edgeFrame, edgesOf, pointInPoly } from './kit.js';

/** Evenly spaced window openings along an edge of length L. */
export function windowCols(L, { bay = 3.2, winW = 1.5, margin = 0.8, minLen = 2.2, pierMin = 0.5, count = 0 } = {}) {
  if (L < minLen) return [];
  const usable = L - 2 * margin;
  const n = count || Math.max(1, Math.floor(usable / bay + 0.35));
  const b = usable / n;
  const w = Math.min(winW, b - pierMin);
  if (w < 0.4) return [];
  const out = [];
  for (let k = 0; k < n; k++) { const c = margin + b * (k + 0.5); out.push([c - w / 2, c + w / 2]); }
  return out;
}

/** Window rows from storey floor levels: [[floorY, sillAbove, headAbove], ...] -> [[y0,y1]]. */
export function rowsFrom(levels) { return levels.map(([f, s, h]) => [f + s, f + h]); }

/** A brick (or any) punched facade with glazed openings, sills and optional heads. */
export function punchedFacade(kit, F, o) {
  const cols = o.cols || windowCols(F.L, o);
  const glazing = o.glazing || {};
  const rows = o.rows;
  const userSkip = o.skip;
  o = { ...o, rows, skip: (ci, ri) => (userSkip ? userSkip(ci, ri) : false) || (o.ground != null && rows[ri][0] < o.ground + 0.15) };
  kit.punched(F, {
    y0: o.y0, y1: o.y1, zones: o.zones, cols, rows: cols.length ? o.rows : [], depth: o.depth ?? 0.3,
    sill: o.sill || null, head: o.head || null, skip: o.skip || null, revealMat: o.revealMat || null,
    fill: (FF, c0, c1, r0, r1, depth, ci, ri) => {
      const g = typeof glazing === 'function' ? glazing(ci, ri, c1 - c0, r1 - r0) : glazing;
      kit.glazing(FF, c0, c1, r0, r1, depth, { glass: o.glass || 'glass', frame: o.frame || 'metal_panel', fw: 0.09, ...g });
    },
  });
  return cols;
}

/** Parapet: inner face, coping on top (wall face itself comes from the facade up to topY). */
export function parapet(kit, F, roofY, topY, { coping = 'sandstone', inner = null, thick = 0.35, proj = 0.06, copeH = 0.22 } = {}) {
  inner = inner || coping; // one material fewer per building: the inner face is only seen from the roof
  const P = F.P;
  kit.quad(inner, P(0, roofY, -thick), P(F.L, roofY, -thick), P(F.L, topY, -thick), P(0, topY, -thick), [-F.nx, 0, -F.nz]);
  kit.obox(coping, F, -proj, F.L + proj, topY, topY + copeH, -thick - 0.04, proj, '');
}

/** Polygon made of the footprint's vertices at the given indices (in order). */
export function subPoly(fp, idxs) { return idxs.map((i) => fp[((i % fp.length) + fp.length) % fp.length]); }
export function range(i, j, n) { const out = []; for (let k = i; ; k = (k + 1) % n) { out.push(k); if (k === j) break; } return out; }

/** True when a->b is an edge of the original footprint (either direction). */
export function isOrigEdge(fp, a, b) {
  const eq = (p, q) => Math.abs(p[0] - q[0]) < 1e-6 && Math.abs(p[1] - q[1]) < 1e-6;
  for (let i = 0; i < fp.length; i++) {
    const p = fp[i], q = fp[(i + 1) % fp.length];
    if ((eq(p, a) && eq(q, b)) || (eq(p, b) && eq(q, a))) return true;
  }
  return false;
}

/** Frames of a part polygon; each frame knows whether it lies on the real footprint (`orig`) or is a chord. */
export function partFrames(fp, poly) {
  return edgesOf(poly).map((e) => ({ ...edgeFrame(e), orig: isOrigEdge(fp, e.a, e.b) }));
}

/** Average ground height along a frame (sampled), and its minimum. */
export function groundAlong(ctx, F, n = 6) {
  let s = 0, mn = Infinity;
  for (let k = 0; k <= n; k++) { const p = F.P((F.L * k) / n, 0, 0.6); const h = ctx.heightAt(p[0], p[2]); s += h; mn = Math.min(mn, h); }
  return { avg: s / (n + 1), min: mn };
}

/**
 * Colliders of the classic landmark with the same id, recorded and re-added unchanged: the hunt's traces are
 * calibrated on them, so the real look keeps every one. The classic meshes are built off-scene and disposed.
 */
export function classicColliders(ctx, classic) {
  const rec = [];
  if (!classic || typeof classic.build !== 'function') return rec;
  const shadow = Object.create(ctx);
  shadow.addCollider = (c) => { rec.push(c); };
  try {
    const obj = classic.build(shadow);
    obj?.traverse?.((o) => { o.geometry?.dispose?.(); });
  } catch (e) { console.warn('T3b: classic collider pass failed', classic.id, e); }
  for (const c of rec) ctx.addCollider?.(c);
  return rec;
}

/** Draw recorded box colliders that sit outside the footprint and are low (steps, terraces) as solid stone. */
export function drawColliderSteps(kit, rec, fp, mat, { maxH = 3.2, ctx = null } = {}) {
  for (const c of rec) {
    if (c.type !== 'box') continue;
    if (c.y1 - c.y0 > maxH + 3) continue;
    if (pointInPoly(c.x, c.z, fp)) continue;
    // classic collider boxes rotate by `rot` about y with w along local x and d along local z
    // visual only: run the solid down into the ground so no step floats over falling terrain (collider unchanged)
    let y0 = c.y0;
    if (ctx?.heightAt) {
      const cs = Math.cos(c.rot || 0), sn = Math.sin(c.rot || 0);
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const x = c.x + (u * c.w / 2) * cs + (v * c.d / 2) * sn, z = c.z - (u * c.w / 2) * sn + (v * c.d / 2) * cs;
        y0 = Math.min(y0, ctx.heightAt(x, z) - 0.3);
      }
    }
    kit.box(mat, c.x, (y0 + c.y1) / 2, c.z, c.w, c.y1 - y0, c.d, c.rot || 0);
  }
}

export function bbox(fp) {
  let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  for (const [x, z] of fp) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
  return { minx, maxx, minz, maxz, cx: (minx + maxx) / 2, cz: (minz + maxz) / 2 };
}

/** Circle through a run of footprint points (least squares centre). */
export function fitCircle(pts) {
  let cx = 0, cz = 0;
  for (const [x, z] of pts) { cx += x; cz += z; }
  cx /= pts.length; cz /= pts.length;
  for (let it = 0; it < 30; it++) {
    let r = 0; for (const [x, z] of pts) r += Math.hypot(x - cx, z - cz); r /= pts.length;
    let gx = 0, gz = 0;
    for (const [x, z] of pts) { const d = Math.hypot(x - cx, z - cz) || 1; gx += (d - r) * (cx - x) / d; gz += (d - r) * (cz - z) / d; }
    cx -= gx / pts.length; cz -= gz / pts.length;
  }
  let r = 0; for (const [x, z] of pts) r += Math.hypot(x - cx, z - cz); r /= pts.length;
  return { cx, cz, r };
}

/**
 * Handrails on stair flights made of recorded classic step boxes (low boxes outside the footprint sharing a rotation):
 * consecutive steps with the same width form a flight; rails run up it at the given fractions of its width.
 */
export function drawStairRails(kit, rec, fp, mat = 'metal_dark', fractions = [-0.25, 0.25]) {
  const steps = rec.filter((c) => c.type === 'box' && c.y1 - c.y0 < 3.6 && !pointInPoly(c.x, c.z, fp) && Math.min(c.w, c.d) < 1.6 && Math.max(c.w, c.d) > 2.5);
  const flights = [];
  for (const s of steps) {
    const f = flights.find((F) => Math.abs(F.w - s.w) < 0.01 && Math.abs(F.rot - (s.rot || 0)) < 1e-3 && Math.hypot(F.last.x - s.x, F.last.z - s.z) < Math.min(s.w, s.d) * 1.6 + 0.2);
    if (f) { f.list.push(s); f.last = s; } else flights.push({ w: s.w, rot: s.rot || 0, list: [s], last: s });
  }
  for (const F of flights) {
    if (F.list.length < 3) continue;
    const L = F.list.slice().sort((p, q) => p.y1 - q.y1);
    const c = Math.cos(F.rot), sn = Math.sin(F.rot);
    const across = F.list[0].w >= F.list[0].d ? [c, -sn] : [sn, c];
    const width = Math.max(F.list[0].w, F.list[0].d);
    for (const fr of fractions) {
      const o = fr * width;
      const a = [L[0].x + across[0] * o, L[0].z + across[1] * o], b = [L[L.length - 1].x + across[0] * o, L[L.length - 1].z + across[1] * o];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 0.5) continue;
      const dx = (b[0] - a[0]) / len, dz = (b[1] - a[1]) / len;
      const RF = edgeFrame({ a, b, L: len, dx, dz, nx: -dz, nz: dx });
      const yAt = (u) => { const t = u / len; const i = Math.min(L.length - 1, Math.round(t * (L.length - 1))); return L[i].y1; };
      kit.railing(mat, RF, 0, len, yAt, 0, 0.95, Math.max(1.2, len / Math.max(2, L.length - 1)));
    }
  }
}
