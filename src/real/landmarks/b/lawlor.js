// Lawlor Events Center (1983), real look. Reference sheet: board T3b.md "Lawlor". Photos: campus-general Uni_83.jpg
// (from the Knowledge Center: drum, piers, glass, plaza stairs), University_of_Nevada_Reno_2009.jpg (left edge).
// A pale precast drum ~14 m tall with vertical panel joints, cantilevered over a recessed dark-glass concourse on
// square concrete piers; flat roof with a low raised crown; plaza steps where the classic colliders are.
import { Kit } from './kit.js';
import { classicColliders, drawColliderSteps, drawStairRails, fitCircle } from './parts.js';

const ID = 'w354410094';

export function buildLawlor(ctx, resolve, classic) {
  const b = ctx.building(ID);
  if (!b || !b.fp || b.fp.length < 20) return null;
  const kit = new Kit('lawlor-events-center');
  const { cx, cz, r: R } = fitCircle(b.fp);
  const B = b.base, TOP = b.eave;
  const SINK = B - 1.5;
  const soffitY = B + 6.0;          // underside of the drum (glass about a third of the drum, Uni_83.jpg)
  const J = soffitY + 0.55 * (b.eave - 0.45 - soffitY); // the one horizontal panel joint
  const recess = 3.6;               // concourse glass behind the drum face
  const N = 120;                    // drum panels (~2.7 m each)
  const P = (a, rr, y) => [cx + Math.cos(a) * rr, y, cz + Math.sin(a) * rr];
  const out = (a) => [Math.cos(a), 0, Math.sin(a)];

  // ---------- precast drum: panels with recessed vertical joints, one horizontal joint, a thin coping ----------
  const jw = 0.09 / R; // joint angle
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * Math.PI * 2, a1 = ((i + 1) / N) * Math.PI * 2;
    const b0 = a0 + jw / 2, b1 = a1 - jw / 2, am = (a0 + a1) / 2;
    for (const [y0, y1] of [[soffitY, J], [J + 0.08, TOP - 0.45]]) {
      kit.quad('concrete_precast', P(b0, R, y0), P(b1, R, y0), P(b1, R, y1), P(b0, R, y1), out(am));
    }
    // horizontal joint: a 5 cm deep groove (back, top, bottom)
    kit.quad('concrete', P(a0, R - 0.05, J), P(a1, R - 0.05, J), P(a1, R - 0.05, J + 0.08), P(a0, R - 0.05, J + 0.08), out(am));
    kit.quad('concrete', P(a0, R, J), P(a1, R, J), P(a1, R - 0.05, J), P(a0, R - 0.05, J), [0, 1, 0]);
    kit.quad('concrete', P(a0, R, J + 0.08), P(a1, R, J + 0.08), P(a1, R - 0.05, J + 0.08), P(a0, R - 0.05, J + 0.08), [0, -1, 0]);
    // joint: two cheeks and a back
    kit.quad('concrete', P(b1, R, soffitY), P(b1, R - 0.05, soffitY), P(b1, R - 0.05, TOP - 0.45), P(b1, R, TOP - 0.45), [-Math.sin(b1), 0, Math.cos(b1)]);
    kit.quad('concrete', P(a1 + jw / 2, R - 0.05, soffitY), P(a1 + jw / 2, R, soffitY), P(a1 + jw / 2, R, TOP - 0.45), P(a1 + jw / 2, R - 0.05, TOP - 0.45), [Math.sin(a1), 0, -Math.cos(a1)]);
    kit.quad('concrete', P(b1, R - 0.05, soffitY), P(a1 + jw / 2, R - 0.05, soffitY), P(a1 + jw / 2, R - 0.05, TOP - 0.45), P(b1, R - 0.05, TOP - 0.45), out(a1));
    // coping, soffit
    kit.quad('concrete', P(a0, R + 0.12, TOP - 0.45), P(a1, R + 0.12, TOP - 0.45), P(a1, R + 0.12, TOP), P(a0, R + 0.12, TOP), out(am));
    kit.quad('concrete', P(a0, R + 0.12, TOP), P(a1, R + 0.12, TOP), P(a1, R - 0.4, TOP), P(a0, R - 0.4, TOP), [0, 1, 0]);
    kit.quad('concrete', P(a0, R + 0.12, TOP - 0.45), P(a1, R + 0.12, TOP - 0.45), P(a1, R, TOP - 0.45), P(a0, R, TOP - 0.45), [0, -1, 0]);
    kit.quad('concrete', P(a0, R, soffitY), P(a1, R, soffitY), P(a1, R - recess, soffitY), P(a0, R - recess, soffitY), [0, -1, 0]);
    // parapet inner face
    kit.quad('concrete', P(a0, R - 0.4, TOP - 1.1), P(a1, R - 0.4, TOP - 1.1), P(a1, R - 0.4, TOP), P(a0, R - 0.4, TOP), [-Math.cos(am), 0, -Math.sin(am)]);
    // concourse glass with mullions every panel and a transom at door head
    kit.quad('glass_curtain', P(a0, R - recess, SINK), P(a1, R - recess, SINK), P(a1, R - recess, soffitY), P(a0, R - recess, soffitY), out(am));
    { const m = P(a0, R - recess + 0.06, 0); kit.box('metal_dark', m[0], (B + soffitY) / 2, m[2], 0.1, soffitY - B, 0.12, -a0); }
    for (const ty of [B + 3.0, B + 3.1]) kit.quad('metal_dark', P(a0, R - recess + 0.08, ty - 0.05), P(a1, R - recess + 0.08, ty - 0.05), P(a1, R - recess + 0.08, ty + 0.05), P(a0, R - recess + 0.08, ty + 0.05), out(am));
  }
  // square piers carrying the drum, every 10 panels
  const rec = classicColliders(ctx, classic);
  const inBox = (x, z) => rec.some((c) => {
    if (c.type !== 'box') return false;
    const cs = Math.cos(c.rot || 0), sn = Math.sin(c.rot || 0), dx = x - c.x, dz = z - c.z;
    return Math.abs(dx * cs - dz * sn) < c.w / 2 + 0.9 && Math.abs(dx * sn + dz * cs) < c.d / 2 + 0.9;
  });
  for (let i = 0; i < N; i += 10) {
    const a = ((i + 0.5) / N) * Math.PI * 2;
    const p = P(a, R - 1.0, 0);
    if (inBox(p[0], p[2])) continue; // no pier through the plaza deck or its stairs
    kit.box('concrete_precast', p[0], (SINK + soffitY) / 2, p[2], 1.3, soffitY - SINK, 1.3, -a);
  }
  // plinth ring and roof with a low crown
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * Math.PI * 2, a1 = ((i + 1) / N) * Math.PI * 2, am = (a0 + a1) / 2;
    kit.quad('concrete', P(a0, R - recess + 0.2, SINK), P(a1, R - recess + 0.2, SINK), P(a1, R - recess + 0.2, B + 0.35), P(a0, R - recess + 0.2, B + 0.35), out(am));
    kit.quad('roof_membrane', P(a0, R - 0.4, TOP - 1.1), P(a1, R - 0.4, TOP - 1.1), P(a1, R * 0.35, TOP - 0.3), P(a0, R * 0.35, TOP - 0.3), [0, 1, 0]);
    kit.tri('roof_membrane', P(a0, R * 0.35, TOP - 0.3), P(a1, R * 0.35, TOP - 0.3), [cx, Math.max(TOP, b.top) + 0.4, cz], [0, 1, 0]);
  }
  kit.roofGear(b.fp.map((p) => [cx + (p[0] - cx) * 0.75, cz + (p[1] - cz) * 0.75]), TOP - 0.7, { count: 6, seed: 94, maxH: 1.8, mat: 'metal_panel', dark: 'metal_dark', edge: 3 });

  drawColliderSteps(kit, rec, b.fp, 'concrete', { ctx });
  drawStairRails(kit, rec, b.fp);
  return kit.build(resolve);
}
