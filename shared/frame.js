// The frame of a rectangular place from its outline in the map data: its own axes in metres, centred on the outline's
// tightest box. Pure: no three.js and no DOM, so the server and the client compute the same points from the same map
// file. It is src/landmarks/lib.js analyzeFootprint without the matrices (shared/quad-hub.test.mjs compares the two).
const signedAreaXZ = (pts) => {
  let s = 0;
  for (let i = 0; i < pts.length; i++) { const [x0, z0] = pts[i], [x1, z1] = pts[(i + 1) % pts.length]; s += x0 * z1 - x1 * z0; }
  return s * 0.5;
};
function cleanRing(pts) {
  const out = [];
  for (const p of pts) { const q = out[out.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.05) out.push([p[0], p[1]]); }
  while (out.length > 2) { const a = out[0], b = out[out.length - 1]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= 0.05) out.pop(); else break; }
  return out;
}
function ensureCCW(pts) { const r = cleanRing(pts); return r.length >= 3 && signedAreaXZ(r) > 0 ? r.slice().reverse() : r; }
function hull(pts) {
  const s = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (s.length <= 3) return s;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const p of s) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = s.length - 1; i >= 0; i--) { const p = s[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  up.pop(); lo.pop();
  return lo.concat(up);
}
/**
 * frameOf(outline, frontDir) -> { w, d, hw, hd, toWorld(lx, lz) -> [x, z], toLocal(x, z) -> [lx, lz] }.
 * `frontDir` picks which way +lz points (the box axis closest to it); +lx is to its left seen from above.
 * Throws on an outline with no area; callers that read map data check the outline first.
 */
export function frameOf(fp, frontDir) {
  const ring = ensureCCW(fp);
  const h = hull(ring);
  let bestA = Infinity, best = null;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    const ex = b[0] - a[0], ez = b[1] - a[1], len = Math.hypot(ex, ez);
    if (len < 1e-4) continue;
    const ux = ex / len, uz = ez / len, vx = -uz, vz = ux;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [x, z] of ring) {
      const pu = x * ux + z * uz, pv = x * vx + z * vz;
      minU = Math.min(minU, pu); maxU = Math.max(maxU, pu); minV = Math.min(minV, pv); maxV = Math.max(maxV, pv);
    }
    const w = maxU - minU, d = maxV - minV;
    if (w * d < bestA) {
      bestA = w * d;
      const cu = (minU + maxU) / 2, cv = (minV + maxV) / 2;
      best = { cx: cu * ux + cv * vx, cz: cu * uz + cv * vz, ux, uz, vx, vz, w, d };
    }
  }
  const fl = Math.hypot(frontDir[0], frontDir[1]) || 1, fdx = frontDir[0] / fl, fdz = frontDir[1] / fl;
  const cands = [
    { fx: best.ux, fz: best.uz, d: best.w, w: best.d }, { fx: -best.ux, fz: -best.uz, d: best.w, w: best.d },
    { fx: best.vx, fz: best.vz, d: best.d, w: best.w }, { fx: -best.vx, fz: -best.vz, d: best.d, w: best.w },
  ];
  let ch = cands[0], bd = -Infinity;
  for (const c of cands) { const dot = c.fx * fdx + c.fz * fdz; if (dot > bd) { bd = dot; ch = c; } }
  const fx = ch.fx, fz = ch.fz, rx = fz, rz = -fx, cx = best.cx, cz = best.cz;
  return {
    w: ch.w, d: ch.d, hw: ch.w / 2, hd: ch.d / 2, toWorld: (lx, lz) => [cx + lx * rx + lz * fx, cz + lx * rz + lz * fz],
    toLocal: (x, z) => [(x - cx) * rx + (z - cz) * rz, (x - cx) * fx + (z - cz) * fz],
  };
}
