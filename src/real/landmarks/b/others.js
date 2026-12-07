// Modern landmarks built from written architectural notes (src/landmarks/NOTES.md) and OSM footprints.
import { Kit, lineFrame } from './kit.js';
import { classicColliders, drawColliderSteps, drawStairRails, groundAlong } from './parts.js';
import { modernBlock, canopy, entrance } from './modern.js';

const faces = (F, deg, tol = 35) => {
  const a = (Math.atan2(F.nx, -F.nz) * 180) / Math.PI;
  const d = Math.abs((((a - deg) % 360) + 540) % 360 - 180);
  return d <= tol;
};

/** Pennington Student Achievement Center (2016): brick wings, glazed central atrium on the east, dark flat canopy on
 *  two round columns, glazed stair lantern (the annex polygon), deep metal roof edges. */
export function buildPennington(ctx, resolve, classic) {
  const b = ctx.building('w404106339'), a = ctx.building('w1430715275');
  if (!b?.fp) return null;
  const kit = new Kit('pennington-sac');
  const floor = Math.min(b.base + 2, b.eave - 15);
  modernBlock(kit, ctx, b.fp, {
    y0: b.base - 1.5, floor, top: b.eave, storeys: 4, wall: 'brick_red', trim: 'sandstone', glass: 'glass', frame: 'metal_dark', seed: 404,
    style: (F) => (F.i === 10 ? 'none' : faces(F, 78) && F.L > 12 ? 'bays' : faces(F, 348) && F.L > 12 ? 'bays' : 'punched'),
  });
  // east front (e10): central double-height atrium glazing + canopy
  const F = modernFrames(b.fp).find((f) => f.i === 10);
  if (F) {
    const g = groundAlong(ctx, F).avg;
    const m0 = F.L * 0.3, m1 = F.L * 0.7;
    kit.punched(F, { y0: b.base - 1.5, y1: b.eave, zones: [{ to: g + 0.5, mat: 'concrete_precast' }, { to: 1e9, mat: 'brick_red' }], cols: [[1.2, m0 - 1.2], [m0, m1], [m1 + 1.2, F.L - 1.2]], rows: [[g + 0.5, b.eave - 1.4]], depth: 0.5,
      fill: (FF, c0, c1, r0, r1, d, ci) => kit.glazing(FF, c0, c1, r0, r1, d, ci === 1
        ? { glass: 'glass_lit', frame: 'metal_panel', mullU: 1.8, transoms: [g + 3.4, g + 8.2, g + 13.0, g + 17.8], fw: 0.1 }
        : { glass: 'glass_curtain', frame: 'metal_panel', mullU: 1.6, transoms: [g + 4.6, g + 9.4, g + 14.2], fw: 0.08 }) });
    kit.band('sandstone', F, b.eave - 1.4, b.eave - 1.1, 0.08);
    canopy(kit, ctx, F, m0 - 2, m1 + 2, g + 7.2, 6.5, { mat: 'metal_dark', cols: 2, colMat: 'metal_panel', r: 0.35 });
  }
  // the glazed stair lantern
  if (a?.fp) {
    modernBlock(kit, ctx, a.fp, { y0: a.base - 1.5, floor: a.base, top: Math.max(a.eave, b.eave) + 2.5, storeys: 4, seed: 1430, style: () => 'curtain', roofGear: false });
    for (const F2 of modernFrames(a.fp)) kit.obox('metal_dark', F2, -1.2, F2.L + 1.2, Math.max(a.eave, b.eave) + 2.5, Math.max(a.eave, b.eave) + 2.9, -0.5, 1.4, '');
  }
  const rec = classicColliders(ctx, classic);
  drawColliderSteps(kit, rec, b.fp, 'concrete', { ctx });
  drawStairRails(kit, rec, b.fp);
  return kit.build(resolve);
}

/** E. L. Wiegand Fitness Center (2017): brick with tall paired blue-glass bays, a full-height glass slot under a
 *  projecting white box, a white awning on round columns along the plaza front. */
export function buildWiegand(ctx, resolve, classic) {
  const b = ctx.building('w499407239');
  if (!b?.fp) return null;
  const kit = new Kit('wiegand-fitness');
  const floor = b.base + 1.5;
  const { frames } = modernBlock(kit, ctx, b.fp, {
    y0: b.base - 1.5, floor, top: b.eave, storeys: 5, wall: 'brick_red', trim: 'concrete_precast', seed: 499,
    style: (F) => (F.L > 14 && (faces(F, 230) || faces(F, 143) || faces(F, 113)) ? 'bays' : F.L > 14 ? 'ribbon' : 'punched'),
  });
  const front = frames.filter((F) => F.L > 12 && faces(F, 105, 25)).sort((p, q) => q.L - p.L)[0]; // the plaza side (east), not the garage side
  if (front) {
    const g = groundAlong(ctx, front).avg;
    const c = front.L / 2;
    // the cantilevered white box over the entry, glazed on its face
    kit.obox('paint_white', front, c - 4, c + 4, b.eave - 3.5, b.eave + 1.2, -1, 3.2, 'f');
    const o = front.P(c - 4, 0, 3.2);
    const BF = lineFrame(o[0], o[2], front.dx, front.dz, 8, front.nx, front.nz);
    kit.punched(BF, { y0: b.eave - 3.5, y1: b.eave + 1.2, zones: [{ to: 1e9, mat: 'paint_white' }], cols: [[0.4, 7.6]], rows: [[b.eave - 3.1, b.eave + 0.8]], depth: 0.3,
      fill: (FF, c0, c1, r0, r1, d) => kit.glazing(FF, c0, c1, r0, r1, d, { glass: 'glass_curtain', frame: 'metal_panel', mullU: 1.2, fw: 0.06 }) });
    entrance(kit, ctx, front, c, { width: 6, height: 3.0, canopyDepth: 0.6 });
    canopy(kit, ctx, front, 1, front.L - 1, g + 3.8, 3.2, { mat: 'paint_white', cols: Math.max(2, Math.round(front.L / 7)), colMat: 'metal_panel', r: 0.16 });
  }
  const rec = classicColliders(ctx, classic);
  drawColliderSteps(kit, rec, b.fp, 'concrete', { ctx });
  drawStairRails(kit, rec, b.fp);
  return kit.build(resolve);
}

/** Church Fine Arts (1960, Neutra; later music wing): low buff-brick galleries with ribbon windows and deep pale
 *  fascias round a courtyard, a dark fly tower, and a glazed music-wing front on N. Virginia St (west). */
export function buildChurchFineArts(ctx, resolve, classic) {
  const b = ctx.building('r5295041');
  if (!b?.fp) return null;
  const kit = new Kit('church-fine-arts');
  const { frames } = modernBlock(kit, ctx, b.fp, {
    y0: b.base - 1.5, floor: b.base + 0.4, top: b.eave, storeys: 3, wall: 'brick_buff', trim: 'concrete', base: 'concrete', coping: 'concrete', seed: 5295,
    holes: b.holes || [], style: (F) => (F.i === 2 ? 'curtain' : F.L > 10 ? 'ribbon' : 'punched'),
  });
  // Neutra's thin deep roof fascias
  for (const F of frames) if (!F.hole && F.L > 3) kit.obox('concrete', F, -0.9, F.L + 0.9, b.eave - 0.15, b.eave + 0.45, -0.3, 1.2, '');
  const rec = classicColliders(ctx, classic);
  for (const r of rec) {
    if (r.type === 'box' && r.y1 - r.y0 > 10) {
      kit.box('bronze_taupe', r.x, (r.y0 + r.y1) / 2, r.z, r.w, r.y1 - r.y0, r.d, r.rot || 0, 'b');
      kit.box('concrete', r.x, r.y1 + 0.2, r.z, r.w + 0.5, 0.4, r.d + 0.5, r.rot || 0);
      // standing-seam ribs on the fly tower's cladding, every 1.2 m
      const c = Math.cos(r.rot || 0), sn = Math.sin(r.rot || 0), ux = [c, -sn], uz = [sn, c];
      for (const [len, other, ax, bx] of [[r.w, r.d, ux, uz], [r.d, r.w, uz, ux]]) {
        const n = Math.round(len / 1.2);
        for (let q = 1; q < n; q++) for (const sd of [-1, 1]) {
          const t = -len / 2 + (len * q) / n, o = sd * (other / 2 + 0.04);
          kit.box('bronze_taupe', r.x + ax[0] * t + bx[0] * o, (r.y0 + r.y1) / 2, r.z + ax[1] * t + bx[1] * o, 0.06, r.y1 - r.y0, 0.08, Math.atan2(-ax[1], ax[0]));
        }
      }
    }
  }
  drawColliderSteps(kit, rec, b.fp, 'concrete', { ctx });
  drawStairRails(kit, rec, b.fp);
  return kit.build(resolve);
}

/** Davidson Mathematics and Science Center (2010): new descriptor (no classic entry). Brick and glass, the curved
 *  west face as a full curtain wall, storey-high bays on the long east face. */
export function buildDavidson(ctx, resolve) {
  const b = ctx.building('w354410048');
  if (!b?.fp) return null;
  const kit = new Kit('davidson-math-science');
  modernBlock(kit, ctx, b.fp, {
    y0: b.base - 1.5, floor: b.base + 0.3, top: b.eave, storeys: 6, wall: 'brick_red', trim: 'sandstone', seed: 4100,
    style: (F) => (F.i <= 12 && F.L < 12 ? 'curtain' : faces(F, 78) && F.L > 30 ? 'bays' : 'punched'),
  });
  const east = modernFrames(b.fp).filter((F) => faces(F, 78) && F.L > 30)[0];
  if (east) entrance(kit, ctx, east, east.L / 2, { width: 5.2 });
  return kit.build(resolve);
}

import { partFrames } from './parts.js';
function modernFrames(fp) { return partFrames(fp, fp); }
