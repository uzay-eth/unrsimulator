// Cut lower-priority pavement at the actual edges of intersecting ways. The mask
// is built from mapped corridors and needs no shipped polygons or texture asset.
import { ribbonNormal } from './walks.js';

const rank = {
  path: 1,
  footway: 2,
  cycleway: 2,
  pedestrian: 3,
  service: 4,
  residential: 5,
  tertiary: 6,
  secondary: 7,
  primary: 8,
  motorway: 9,
};
const cell = 32;
const key = (x, z) => x * 65536 + z;
const cross = (ax, az, bx, bz) => ax * bz - az * bx;
const area = (p) => {
  let twice = 0;
  for (let i = 1; i < p.length - 1; i++)
    twice += cross(p[i][0] - p[0][0], p[i][1] - p[0][1], p[i + 1][0] - p[0][0], p[i + 1][1] - p[0][1]);
  return twice;
};

export function roadMask(roads, width = (r) => r.w) {
  const cells = new Map(),
    order = new Map();
  const sorted = roads
    .filter((r) => rank[r.kind] && !r.tunnel && !r.bridge)
    .sort((a, b) => rank[a.kind] - rank[b.kind] || width(a) - width(b) || a.id.localeCompare(b.id));
  for (const [index, r] of sorted.entries()) {
    order.set(r, index);
    let previous;
    for (let i = 0; i < r.pts.length; i++) {
      const [x, z] = r.pts[i],
        [nx, nz] = ribbonNormal(r.pts, i),
        h = width(r) / 2;
      const ends = [
        [x - nx * h, z - nz * h],
        [x + nx * h, z + nz * h],
      ];
      if (previous) {
        // Two triangles also cover tightly folded bends whose quad is concave.
        for (const poly of [
          [previous[0], previous[1], ends[0]],
          [previous[1], ends[1], ends[0]],
        ]) {
          const signed = area(poly);
          if (Math.abs(signed) < 1e-7) continue;
          if (signed < 0) poly.reverse();
          const x0 = Math.min(...poly.map((p) => p[0])),
            x1 = Math.max(...poly.map((p) => p[0]));
          const z0 = Math.min(...poly.map((p) => p[1])),
            z1 = Math.max(...poly.map((p) => p[1]));
          const row = { poly, index, x0, x1, z0, z1, layer: r.layer || 0, stamp: 0 };
          for (let a = Math.floor(x0 / cell); a <= Math.floor(x1 / cell); a++)
            for (let b = Math.floor(z0 / cell); b <= Math.floor(z1 / cell); b++) {
              const k = key(a, b);
              if (!cells.has(k)) cells.set(k, []);
              cells.get(k).push(row);
            }
        }
      }
      previous = ends;
    }
  }
  let stamp = 0;
  return function trim(pos, idx, start, attrs, road) {
    const priority = road ? order.get(road) : -1;
    if (priority === undefined || start === idx.length) return;
    const end = idx.length,
      tail = [];
    for (let i = start; i < end; i += 3) {
      const a = idx[i],
        b = idx[i + 1],
        c = idx[i + 2];
      const ax = pos[3 * a],
        az = pos[3 * a + 2],
        bx = pos[3 * b],
        bz = pos[3 * b + 2],
        cx = pos[3 * c],
        cz = pos[3 * c + 2];
      const x0 = Math.min(ax, bx, cx),
        x1 = Math.max(ax, bx, cx),
        z0 = Math.min(az, bz, cz),
        z1 = Math.max(az, bz, cz);
      stamp++;
      let pieces;
      for (let col = Math.floor(x0 / cell); col <= Math.floor(x1 / cell); col++)
        for (let row = Math.floor(z0 / cell); row <= Math.floor(z1 / cell); row++) {
          for (const m of cells.get(key(col, row)) || []) {
            if (
              m.index <= priority ||
              m.stamp === stamp ||
              m.layer !== (road?.layer || 0) ||
              x0 >= m.x1 ||
              x1 <= m.x0 ||
              z0 >= m.z1 ||
              z1 <= m.z0
            )
              continue;
            m.stamp = stamp;
            pieces ??= [
              [
                [ax, az, a],
                [bx, bz, b],
                [cx, cz, c],
              ],
            ];
            const next = [];
            for (const polygon of pieces) subtract(polygon, m.poly, next, pos, attrs);
            pieces = next;
          }
        }
      if (!pieces) tail.push(a, b, c);
      else
        for (const poly of pieces)
          for (let p = 1; p < poly.length - 1; p++) tail.push(poly[0][2], poly[p][2], poly[p + 1][2]);
    }
    idx.length = start;
    for (const v of tail) idx.push(v);
  };
}

function subtract(subject, clip, out, pos, attrs) {
  // Reject separated polygons (including common edges) before generating vertices.
  for (const [poly, other] of [
    [clip, subject],
    [subject, clip],
  ]) {
    const sign = area(poly) > 0 ? 1 : -1;
    for (let i = 0; i < poly.length; i++) {
      const [x, z] = poly[i],
        [a, b] = poly[(i + 1) % poly.length];
      if (other.every((p) => sign * cross(a - x, b - z, p[0] - x, p[1] - z) <= 1e-8)) {
        out.push(subject);
        return;
      }
    }
  }
  let remaining = subject;
  for (let i = 0; i < clip.length && remaining.length; i++) {
    const [x, z] = clip[i],
      [a, b] = clip[(i + 1) % clip.length],
      dx = a - x,
      dz = b - z;
    const inside = [],
      outside = [];
    let prev = remaining.at(-1),
      prevD = cross(dx, dz, prev[0] - x, prev[1] - z);
    for (const cur of remaining) {
      const d = cross(dx, dz, cur[0] - x, cur[1] - z);
      if (prevD < 0 !== d < 0) {
        const t = prevD / (prevD - d),
          from = prev[2],
          to = cur[2];
        let cut;
        if (t < 1e-8) cut = prev;
        else if (t > 1 - 1e-8) cut = cur;
        else {
          const k = pos.length / 3,
            px = prev[0] + (cur[0] - prev[0]) * t,
            pz = prev[1] + (cur[1] - prev[1]) * t;
          pos.push(px, pos[3 * from + 1] + (pos[3 * to + 1] - pos[3 * from + 1]) * t, pz);
          for (const [values, stride] of attrs)
            if (values?.length)
              for (let n = 0; n < stride; n++) {
                values.push(
                  values[from * stride + n] + (values[to * stride + n] - values[from * stride + n]) * t,
                );
              }
          cut = [px, pz, k];
        }
        inside.push(cut);
        outside.push(cut);
      }
      (d < 0 ? outside : inside).push(cur);
      prev = cur;
      prevD = d;
    }
    if (outside.length >= 3 && Math.abs(area(outside)) > 1e-7) out.push(outside);
    remaining = inside;
  }
}
