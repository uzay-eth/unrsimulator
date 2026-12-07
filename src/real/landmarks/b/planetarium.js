// Fleischmann Planetarium (1963), real look. Reference sheet: board T3b.md "Planetarium". Photos: planetarium/
// Fleischmann_Atmospherium_Planetarium.JPG (south prow close), ..._11141908115_.jpg (from the south-east, far),
// ..._21168999228_.jpg. A thin white saddle (hyperbolic paraboloid) shell rising at both curved ends over tall glass
// walls with deep dark-bronze fins; board-formed coffered soffit; low concrete side wings.
import * as THREE from 'three';
import { Kit } from './kit.js';
import { partFrames, classicColliders, drawColliderSteps, fitCircle, subPoly, range } from './parts.js';

const ID = 'w354410066';

export function buildPlanetarium(ctx, resolve, classic) {
  const b = ctx.building(ID);
  if (!b || !b.fp || b.fp.length !== 22) return null;
  const fp = b.fp;
  const kit = new Kit('planetarium');
  const SINK = b.base - 1.2;
  // long axis between the centres of the two curved ends
  const south = fitCircle(subPoly(fp, range(2, 8, fp.length)));
  const north = fitCircle(subPoly(fp, range(13, 19, fp.length)));
  const cx = (south.cx + north.cx) / 2, cz = (south.cz + north.cz) / 2;
  let ax = south.cx - north.cx, az = south.cz - north.cz;
  const al = Math.hypot(ax, az) || 1; const half = al / 2 + (south.r + north.r) / 2; ax /= al; az /= al;
  const tx = -az, tz = ax;
  let T = 0; for (const [x, z] of fp) T = Math.max(T, Math.abs((x - cx) * tx + (z - cz) * tz));
  const Ytop = b.top - 0.15, Yside = b.base + 4.2, Y0 = (Ytop + Yside) / 2 + 0.4;
  const A = Ytop - Y0, C = Y0 - Yside;
  const saddle = (x, z) => {
    const s = ((x - cx) * ax + (z - cz) * az) / half, t = ((x - cx) * tx + (z - cz) * tz) / T;
    return Y0 + A * s * s - C * t * t;
  };

  // ---------- roof shell: rings from the centre out to the footprint pushed 1.4 m outward ----------
  // shell outline: the footprint's radius per direction from the centre, with the narrow side wings filtered out
  // (median) and smoothed, pushed out 1.2 m at the flanks and up to 3.2 m at the two prows
  const AN = 144;
  const rayR = (th) => {
    const dx = Math.cos(th), dz = Math.sin(th); let best = 0;
    for (let i = 0; i < fp.length; i++) {
      const [x1, z1] = fp[i], [x2, z2] = fp[(i + 1) % fp.length];
      const ex = x2 - x1, ez = z2 - z1, den = dx * ez - dz * ex;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((x1 - cx) * ez - (z1 - cz) * ex) / den, u = ((x1 - cx) * dz - (z1 - cz) * dx) / den;
      if (t > 0 && u >= 0 && u <= 1) best = Math.max(best, t);
    }
    return best;
  };
  const raw = []; for (let i = 0; i < AN; i++) raw.push(rayR((i / AN) * Math.PI * 2));
  const med = raw.map((_, i) => { const w = []; for (let k = -9; k <= 9; k++) w.push(raw[(i + k + AN) % AN]); w.sort((p, q) => p - q); return w[9]; });
  const sm = med.map((_, i) => { let a = 0; for (let k = -3; k <= 3; k++) a += med[(i + k + AN) % AN]; return a / 7; });
  const rim = sm.map((r, i) => {
    const th = (i / AN) * Math.PI * 2, dx = Math.cos(th), dz = Math.sin(th);
    const along = Math.abs(dx * ax + dz * az);
    const rr = r + 1.2 + 2.0 * along ** 4;
    return [cx + dx * rr, cz + dz * rr];
  });
  const RINGS = 12, TH = 0.32;
  const shell = (off, flip) => {
    const pos = [], idx = [];
    const M = rim.length;
    for (let j = 0; j <= RINGS; j++) {
      const r = j / RINGS;
      for (let i = 0; i < M; i++) {
        const x = cx + (rim[i][0] - cx) * r, z = cz + (rim[i][1] - cz) * r;
        pos.push(x, saddle(x, z) + off, z);
      }
    }
    for (let j = 0; j < RINGS; j++) for (let i = 0; i < M; i++) {
      const a = j * M + i, b2 = j * M + ((i + 1) % M), c = (j + 1) * M + ((i + 1) % M), d = (j + 1) * M + i;
      if (flip) idx.push(a, c, b2, a, d, c); else idx.push(a, b2, c, a, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    // make the top face up / the soffit face down whatever the outline's winding
    const nrm = g.attributes.normal; let sy = 0; for (let i = 0; i < nrm.count; i++) sy += nrm.getY(i);
    if ((sy < 0) !== flip) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } g.computeVertexNormals(); }
    return g;
  };
  kit.geom('concrete', shell(0, false));
  kit.geom('board_concrete', shell(-TH, true));
  // thin white edge band, slightly turned up
  for (let i = 0; i < rim.length; i++) {
    const p = rim[i], q = rim[(i + 1) % rim.length];
    const yp = saddle(p[0], p[1]), yq = saddle(q[0], q[1]);
    const out = [(p[0] + q[0]) / 2 - cx, 0, (p[1] + q[1]) / 2 - cz];
    kit.quad('concrete', [p[0], yp - TH - 0.05, p[1]], [q[0], yq - TH - 0.05, q[1]], [q[0], yq + 0.08, q[1]], [p[0], yp + 0.08, p[1]], out);
  }

  // ---------- walls ----------
  const glassEdge = (i) => (i >= 1 && i <= 8) || (i >= 12 && i <= 19);
  for (const F of partFrames(fp, fp)) {
    const top = (u) => { const p = F.P(u, 0, 0); return saddle(p[0], p[2]) - TH - 0.02; };
    const P = F.P;
    if (!glassEdge(F.i)) {
      const wt = (u) => Math.min(top(u), b.base + 3.7);
      kit.quad('board_concrete', P(0, SINK, 0), P(F.L, SINK, 0), P(F.L, wt(F.L), 0), P(0, wt(0), 0), [F.nx, 0, F.nz]);
      kit.obox('concrete', F, -0.1, F.L + 0.1, b.base + 3.7, b.base + 3.95, -0.3, 0.12, '');
      continue;
    }
    // glass set 0.3 m back, deep bronze fins at every vertex and every ~1.7 m, thin transoms every ~1.65 m
    const d = 0.3;
    kit.quad('glass_curtain', P(0, SINK, -d), P(F.L, SINK, -d), P(F.L, top(F.L), -d), P(0, top(0), -d), [F.nx, 0, F.nz]);
    const nf = Math.max(1, Math.round(F.L / 1.3));
    for (let k = 0; k <= nf; k++) {
      const u = (F.L * k) / nf;
      kit.obox('metal_dark', F, u - 0.05, u + 0.05, SINK, top(u), -d, 0.12, 'k');
    }
    const lo = Math.min(top(0), top(F.L)) - 0.1;
    for (let y = b.base + 1.65; y < lo; y += 1.65) kit.obox('metal_dark', F, 0, F.L, y - 0.035, y + 0.035, -d, -d + 0.08, 'klr');
    // concrete sill wall at the foot
    kit.obox('concrete', F, 0, F.L, SINK, b.base + 0.45, -d - 0.05, 0.05, 'k');
  }
  kit.slab('board_concrete', fp, b.base + 0.02);
  kit.slab('roof_membrane', fp, b.base + 3.7); // wing roofs and, seen through the glass, the lobby mezzanine

  const rec = classicColliders(ctx, classic);
  drawColliderSteps(kit, rec, fp, 'concrete', { ctx });
  return kit.build(resolve);
}
