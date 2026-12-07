// Mathewson-IGT Knowledge Center (2008), real look. Reference sheet: board T3b.md "KC". Photos: campus-general
// Mikc-unevadareno.jpg, Uni_2_26.jpg (west front, square on), UNR_KnowledgeCenter120520.jpg, UNR_CampusNorth-12-05-20.jpg.
// Footprint w354410128 split into three parts: the rotunda (NW circle), the main block, the south tower.
import { Kit, rng } from './kit.js';
import { groundAlong, punchedFacade, parapet, subPoly, range, partFrames, classicColliders, drawColliderSteps, drawStairRails, fitCircle, windowCols } from './parts.js';

const ID = 'w354410128';

export function buildKnowledgeCenter(ctx, resolve, classic) {
  const b = ctx.building(ID);
  if (!b || !b.fp || b.fp.length !== 77) return null; // the split below is written for this footprint
  const fp = b.fp;
  const n = fp.length;
  const EAVE = b.eave, TOP = b.top;
  // the arcade stands on the upper plaza: floor level = ground just outside the middle of the west front
  const fm = [(fp[8][0] + fp[9][0]) / 2 - 0.93 * 2, (fp[8][1] + fp[9][1]) / 2 + 0.38 * 2];
  const B = Math.max(b.base, Math.min(EAVE - 18, ctx.heightAt(fm[0], fm[1]) - 0.1));
  const k = (EAVE - B) / 22.6; // storey scale so the parapet lands on the data eave
  const kit = new Kit('knowledge-center');
  const R = rng(354410128);

  // storeys (m above B): arcade storeys 0-5.6-11, entablature 11-12.4, upper storeys 12.4-16.6-21, parapet to 22.6
  const SINK = Math.min(b.base, B) - 1.4;
  const MAIN_TOP = EAVE, MAIN_ROOF = EAVE - 0.8;
  const ROT_TOP = B + 13.4 * k;
  const TOWER_TOP = Math.min(EAVE + 1.8, TOP - 3.2);
  const zones = (top) => [{ to: B + 1.4 * k, mat: 'sandstone' }, { to: top + 10, mat: 'brick_red' }];
  const glassStd = { mullU: 0, transoms: [], fw: 0.06 };

  const rotIdx = range(68, 8, n);
  const towerIdx = range(9, 15, n);
  const mainIdx = [8, 9, ...range(15, 68, n)];
  const rot = subPoly(fp, rotIdx), tower = subPoly(fp, towerIdx), main = subPoly(fp, mainIdx);

  // ---------- main block ----------
  const rowsMain = [[B + 1.7 * k, B + 4.7 * k], [B + 6.5 * k, B + 9.6 * k], [B + 12.6 * k, B + 15.2 * k], [B + 17.2 * k, B + 19.8 * k]];
  for (const F of partFrames(fp, main)) {
    const isFront = F.orig && Math.abs(F.a[0] - fp[8][0]) < 1e-6 && Math.abs(F.a[1] - fp[8][1]) < 1e-6;
    if (isFront) { frontArcade(kit, F, B, MAIN_TOP, MAIN_ROOF, k); continue; }
    if (!F.orig) {
      // chord to the rotunda shows above the rotunda's cornice; chord to the tower is inside the tower
      const toRot = Math.abs(F.b[0] - fp[8][0]) < 1e-6 && Math.abs(F.b[1] - fp[8][1]) < 1e-6;
      if (!toRot) continue;
      punchedFacade(kit, F, { y0: ROT_TOP, y1: MAIN_TOP, zones: zones(MAIN_TOP), rows: rowsMain.slice(2), bay: 3.6, winW: 1.7, margin: 1.4, sill: 'sandstone', glazing: glassStd });
      kit.band('sandstone', F, B + 21.0 * k, B + 21.3 * k, 0.06);
      parapet(kit, F, MAIN_ROOF, MAIN_TOP, { coping: 'sandstone' });
      continue;
    }
    const big = F.L > 6;
    if (F.nz > 0.8 && F.L >= 7) {
      // south side (University_of_Nevada_Reno_2009.jpg): four-storey aluminium curtain-wall bays between brick piers
      const n = Math.max(1, Math.round(F.L / 10.5)), bw = F.L / n, gw = Math.min(6.6, bw - 3.2);
      const cols = []; for (let q = 0; q < n; q++) { const c = bw * (q + 0.5); cols.push([c - gw / 2, c + gw / 2]); }
      punchedFacade(kit, F, {
        y0: SINK, y1: MAIN_TOP, zones: zones(MAIN_TOP), cols, rows: [[B + 1.5 * k, B + 19.9 * k]], depth: 0.3, ground: groundAlong(ctx, F).avg - 1.2,
        glazing: { glass: 'glass_curtain', frame: 'metal_panel', mullU: 1.3, transoms: [B + 5.6 * k, B + 6.3 * k, B + 11.0 * k, B + 11.7 * k, B + 16.4 * k, B + 17.1 * k], spandrel: 'metal_panel', spandrelRows: [[B + 5.6 * k, B + 6.3 * k], [B + 11.0 * k, B + 11.7 * k], [B + 16.4 * k, B + 17.1 * k]], fw: 0.11, fd: 0.26, deep: 5 },
      });
      kit.band('sandstone', F, B + 1.3 * k, B + 1.55 * k, 0.08);
      kit.band('sandstone', F, B + 21.0 * k, B + 21.3 * k, 0.06);
      parapet(kit, F, MAIN_ROOF, MAIN_TOP, { coping: 'sandstone' });
      continue;
    }
    punchedFacade(kit, F, {
      y0: SINK, y1: MAIN_TOP, zones: zones(MAIN_TOP), rows: rowsMain, bay: 3.6, winW: big ? 1.7 : 1.3, margin: big ? 1.4 : 0.6,
      minLen: 2.4, sill: 'sandstone', glazing: (ci, ri) => (ri < 2 ? { mullU: 0, transoms: [ri === 0 ? B + 3.9 * k : B + 8.8 * k] } : glassStd),
    });
    kit.band('sandstone', F, B + 1.3 * k, B + 1.55 * k, 0.08);
    kit.band('sandstone', F, B + 11.0 * k, B + 11.7 * k, 0.14);
    kit.band('sandstone', F, B + 21.0 * k, B + 21.3 * k, 0.06);
    parapet(kit, F, MAIN_ROOF, MAIN_TOP, { coping: 'sandstone' });
  }
  kit.slab('roof_membrane', main, MAIN_ROOF);
  kit.roofGear(main, MAIN_ROOF, { count: 9, seed: 7, maxH: 2.4, mat: 'metal_panel', dark: 'metal_dark', edge: 5 });

  // ---------- rotunda ----------
  const circ = fitCircle(subPoly(fp, range(69, 6, n)));
  for (const F of partFrames(fp, rot)) {
    if (!F.orig) continue;
    punchedFacade(kit, F, {
      y0: SINK, y1: ROT_TOP, zones: zones(ROT_TOP), rows: [[B + 1.7 * k, B + 9.6 * k], [B + 10.5 * k, B + 12.2 * k]],
      cols: F.L > 2.4 ? windowCols(F.L, { count: 1, winW: 1.35, margin: 0.3 }) : [], sill: 'sandstone', head: 'sandstone',
      glazing: (ci, ri) => (ri === 0 ? { transoms: [B + 5.0 * k, B + 5.6 * k], fw: 0.06 } : glassStd),
    });
    kit.band('sandstone', F, B + 1.3 * k, B + 1.55 * k, 0.08);
    kit.band('sandstone', F, B + 9.9 * k, B + 10.25 * k, 0.1);
  }
  // cornice ring, attic and the silver standing-seam dome
  kit.cylinder('sandstone', circ.cx, circ.cz, circ.r + 0.38, ROT_TOP, ROT_TOP + 0.75, 40, 'tb');
  kit.cylinder('sandstone', circ.cx, circ.cz, circ.r - 0.1, ROT_TOP + 0.75, ROT_TOP + 1.45, 40, 't');
  kit.cylinder('sandstone', circ.cx, circ.cz, circ.r + 0.05, ROT_TOP + 1.45, ROT_TOP + 1.7, 40, 't');
  const domeR = circ.r - 0.25;
  kit.dome('metal_panel', circ.cx, ROT_TOP + 1.7, circ.cz, domeR, 3.7, { seg: 48, rings: 14, ribs: 32, ribMat: 'roof_standing_seam' });
  // small lantern on the crown (UNR_CampusNorth-12-05-20.jpg)
  kit.cylinder('metal_panel', circ.cx, circ.cz, 1.7, ROT_TOP + 1.7 + 3.45, ROT_TOP + 1.7 + 4.05, 24, '');
  kit.dome('metal_panel', circ.cx, ROT_TOP + 1.7 + 4.05, circ.cz, 1.75, 0.75, { seg: 24, rings: 6 });

  // ---------- south tower ----------
  const tc = tower.reduce((s, p) => [s[0] + p[0] / tower.length, s[1] + p[1] / tower.length], [0, 0]);
  for (const F of partFrames(fp, tower)) {
    const y0 = F.orig ? SINK : MAIN_TOP;
    const wide = F.L > 8;
    const rows = F.orig ? [[B + 1.7 * k, B + 10.0 * k], [B + 12.6 * k, B + 15.2 * k], [B + 17.2 * k, B + 19.8 * k], [B + 21.6 * k, B + 23.6 * k]] : [[B + 23.0 * k, B + 23.6 * k]];
    punchedFacade(kit, F, {
      y0, y1: TOWER_TOP, zones: zones(TOWER_TOP), rows,
      cols: F.L > 5 ? windowCols(F.L, { count: 1, winW: wide ? 3.6 : 2.6, margin: 1 }) : F.L > 2.6 ? windowCols(F.L, { count: 1, winW: 1.1, margin: 0.5 }) : [],
      sill: 'sandstone', skip: (ci, ri) => !F.orig,
      glazing: (ci, ri, w) => (ri === 0 ? { mullU: w / 3, transoms: [B + 5.0 * k, B + 5.6 * k, B + 8.0 * k] } : { mullU: w > 2 ? w / 2 : 0, fw: 0.07 }),
    });
    if (F.orig) { kit.band('sandstone', F, B + 1.3 * k, B + 1.55 * k, 0.08); kit.band('sandstone', F, B + 11.0 * k, B + 11.7 * k, 0.14); kit.band('sandstone', F, B + 20.4 * k, B + 20.8 * k, 0.1); }
    kit.band('sandstone', F, TOWER_TOP - 0.9, TOWER_TOP - 0.2, 0.32);
    parapet(kit, F, TOWER_TOP - 0.5, TOWER_TOP, { coping: 'sandstone' });
  }
  kit.slab('roof_membrane', tower, TOWER_TOP - 0.5);
  const tdR = 3.3;
  const tdTop = Math.min(TOP, TOWER_TOP + 4.85);
  kit.cylinder('sandstone', tc[0], tc[1], tdR + 0.35, TOWER_TOP - 0.5, TOWER_TOP + 0.6, 32, 't');
  kit.cylinder('sandstone', tc[0], tc[1], tdR + 0.1, TOWER_TOP + 0.6, TOWER_TOP + 0.85, 32, 't');
  kit.dome('metal_panel', tc[0], TOWER_TOP + 0.85, tc[1], tdR, Math.max(1.5, tdTop - (TOWER_TOP + 0.85) - 0.35), { seg: 36, rings: 12, ribs: 20, ribMat: 'roof_standing_seam' });
  kit.cylinder('metal_panel', tc[0], tc[1], 0.3, tdTop - 0.4, tdTop, 10, 't');

  // ---------- plaza steps (where the classic colliders are) ----------
  const rec = classicColliders(ctx, classic);
  drawColliderSteps(kit, rec, fp, 'sidewalk_concrete', { ctx });
  drawStairRails(kit, rec, fp);
  void R;
  return kit.build(resolve);
}

/** The west front: five-arch two-storey arcade with a glazed loggia behind, entablature, pier-and-glass upper storeys. */
function frontArcade(kit, F, B, top, roofY, k) {
  const y0 = B - 1.2 - 0 * k, spring = B + 7.6 * k, arcTop = B + 11.0 * k;
  const u0 = 1.0, u1 = F.L - 0.6, pier = 2.4, nArch = 5;
  const span = (u1 - u0 - pier * (nArch + 1)) / nArch;
  const loggia = 3.0, ring = 0.9;
  // wall bits either side of the arcade
  kit.punched(F, { y0, y1: arcTop, zones: [{ to: B + 1.4 * k, mat: 'sandstone' }, { to: 99999, mat: 'brick_red' }], cols: [[u0, u1]], rows: [[y0, arcTop]], depth: 0, fill: null });
  kit.arcade(F, { u0, u1, n: nArch, pier, y0, spring, top: arcTop, depth: ring, mat: 'brick_red', soffitMat: 'brick_red', baseMat: 'sandstone', baseH: B + 2.2 * k - y0 });
  // cast-stone pilaster strips on the piers and imposts at the spring line
  for (let q = 0; q <= nArch; q++) {
    const p0 = u0 + q * (span + pier), c = p0 + pier / 2;
    kit.obox('sandstone', F, c - 0.5, c + 0.5, B + 2.2 * k, spring - 0.3, -0.02, 0.07, 'kb');
    kit.obox('sandstone', F, p0 - 0.05, p0 + pier + 0.05, spring - 0.3, spring, -ring - 0.02, 0.1, 'k');
  }
  // loggia: back glazing, ceiling, end walls, floor
  const P = F.P;
  const back = { ...F, P: (u, y, w = 0) => P(u, y, w - loggia) };
  kit.glazing(back, u0, u1, B + 0.15 * k, arcTop - 0.25, 0, { glass: 'glass_curtain', frame: 'metal_panel', mullU: 1.55, transoms: [B + 3.2 * k, B + 8.4 * k], spandrel: 'metal_panel', spandrelRows: [[B + 5.3 * k, B + 6.0 * k]], fw: 0.11, fd: 0.26, deep: 6 });
  kit.quad('sandstone', P(u0, arcTop - 0.25, -ring), P(u1, arcTop - 0.25, -ring), P(u1, arcTop - 0.25, -loggia), P(u0, arcTop - 0.25, -loggia), [0, -1, 0]);
  kit.quad('brick_red', P(u0, y0, -ring), P(u0, y0, -loggia), P(u0, arcTop, -loggia), P(u0, arcTop, -ring), [F.dx, 0, F.dz]);
  kit.quad('brick_red', P(u1, y0, -ring), P(u1, y0, -loggia), P(u1, arcTop, -loggia), P(u1, arcTop, -ring), [-F.dx, 0, -F.dz]);
  kit.quad('sidewalk_concrete', P(u0, B + 0.12 * k, 0), P(u1, B + 0.12 * k, 0), P(u1, B + 0.12 * k, -loggia), P(u0, B + 0.12 * k, -loggia), [0, 1, 0]);
  // entrance in the middle arch: lit doors and a slim metal canopy
  const mc = u0 + pier + 2 * (span + pier) + span / 2;
  kit.wall('glass_lit', back, mc - 2.6, mc + 2.6, B + 0.15 * k, B + 3.0 * k, 0.05);
  for (const d of [-2.6, -1.3, 0, 1.3, 2.6]) kit.obox('metal_dark', back, mc + d - 0.05, mc + d + 0.05, B + 0.15 * k, B + 3.0 * k, 0, 0.12, 'k');
  kit.obox('metal_panel', back, mc - 3.0, mc + 3.0, B + 3.6 * k, B + 3.9 * k, 0, 2.2, '');
  // entablature with a projecting cornice and the building's name cut into it (Uni_2_26.jpg)
  kit.band('sandstone', F, arcTop, B + 12.4 * k, 0.3);
  { const mc2 = (u0 + u1) / 2; kit.sign(F, mc2 - 13, mc2 + 13, arcTop + 0.32, B + 12.4 * k - 0.3, ['MATHEWSON - IGT  KNOWLEDGE  CENTER'], { color: 'rgba(120,104,80,0.95)', shadow: 'rgba(255,250,235,0.5)', w: 0.32 }); }
  kit.band('sandstone', F, B + 12.4 * k, B + 12.7 * k, 0.45);
  // upper storeys: brick piers over the arcade piers, deep glazed bays between
  const cols = [];
  for (let q = 0; q < nArch; q++) { const a0 = u0 + pier + q * (span + pier); cols.push([a0 + 0.3, a0 + span - 0.3]); }
  kit.punched(F, {
    y0: B + 12.7 * k, y1: top, zones: [{ to: 99999, mat: 'brick_red' }], cols, rows: [[B + 13.1 * k, B + 20.4 * k]], depth: 0.9,
    fill: (FF, c0, c1, r0, r1, depth) => kit.glazing(FF, c0, c1, r0, r1, depth, { glass: 'glass_curtain', frame: 'metal_panel', mullU: 1.5, transoms: [B + 16.4 * k, B + 17.0 * k], spandrel: 'metal_panel', spandrelRows: [[B + 16.4 * k, B + 17.0 * k]], fw: 0.11, fd: 0.26, deep: 5 }),
  });
  kit.band('sandstone', F, B + 21.0 * k, B + 21.3 * k, 0.06);
  parapet(kit, F, roofY, top, { coping: 'sandstone' });
  // glazed barrel vault over the middle bay, as in Uni_2_26
  const vc = (cols[2][0] + cols[2][1]) / 2, vr = (cols[2][1] - cols[2][0]) / 2 + 0.4, vy = top - 0.2;
  const seg = 12, len = 9;
  for (let j = 0; j < seg; j++) {
    const t0 = Math.PI - (j / seg) * Math.PI, t1 = Math.PI - ((j + 1) / seg) * Math.PI;
    const a = P(vc + Math.cos(t0) * vr, vy + Math.sin(t0) * vr * 0.55, -0.6), b = P(vc + Math.cos(t1) * vr, vy + Math.sin(t1) * vr * 0.55, -0.6);
    const c = P(vc + Math.cos(t1) * vr, vy + Math.sin(t1) * vr * 0.55, -0.6 - len), d = P(vc + Math.cos(t0) * vr, vy + Math.sin(t0) * vr * 0.55, -0.6 - len);
    const tm = (t0 + t1) / 2;
    kit.quad('glass_curtain', a, b, c, d, [Math.cos(tm) * F.dx, Math.sin(tm), Math.cos(tm) * F.dz]);
    kit.obox('metal_panel', { ...F, P: (u, y, w) => P(u, y, w) }, vc + Math.cos(t0) * vr - 0.05, vc + Math.cos(t0) * vr + 0.05, vy + Math.sin(t0) * vr * 0.55, vy + Math.sin(t0) * vr * 0.55 + 0.1, -0.6 - len, -0.6, 'b');
  }
  // gable ends of the vault
  for (const w of [-0.6, -0.6 - len]) {
    for (let j = 0; j < seg; j++) {
      const t0 = Math.PI - (j / seg) * Math.PI, t1 = Math.PI - ((j + 1) / seg) * Math.PI;
      kit.tri('glass_curtain', P(vc, vy, w), P(vc + Math.cos(t0) * vr, vy + Math.sin(t0) * vr * 0.55, w), P(vc + Math.cos(t1) * vr, vy + Math.sin(t1) * vr * 0.55, w), w > -1 ? [F.nx, 0, F.nz] : [-F.nx, 0, -F.nz]);
    }
  }
}
