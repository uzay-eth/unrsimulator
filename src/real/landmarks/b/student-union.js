// Joe Crowley Student Union (2007), real look. Reference sheet: board T3b.md "JCSU". Photo: campus-general
// Joe_Crowley_Student_Union_University_of_Nevada_Reno_Nevada_11142462945_.jpg (south front from the brick-paved street).
import { Kit, lineFrame } from './kit.js';
import { punchedFacade, parapet, partFrames, classicColliders, drawColliderSteps, groundAlong, windowCols } from './parts.js';

const ID = 'w354410080';

export function buildStudentUnion(ctx, resolve, classic) {
  const b = ctx.building(ID);
  if (!b || !b.fp || b.fp.length < 30) return null;
  const fp = b.fp;
  const kit = new Kit('student-union');
  const B = b.base, EAVE = b.eave;
  const k = (EAVE - B) / 20.5; // design section: 4 storeys of ~4.6 m + roof fascia, scaled onto the data eave
  const y = (v) => B + v * k;
  const SINK = B - 1.5;
  const ROOF = EAVE - 0.22;
  const rows = [[y(1.0), y(3.9)], [y(5.9), y(8.7)], [y(10.4), y(13.2)]];
  const zones = [{ to: B + 0.7, mat: 'concrete_precast' }, { to: y(14.0), mat: 'brick_red' }, { to: y(14.6), mat: 'sandstone' }, { to: 1e9, mat: 'brick_red' }];
  const window3 = (ci, ri, w) => ({ mullU: w / 3, transoms: [], fw: 0.07, fd: 0.1 });

  const frames = partFrames(fp, fp);
  for (const F of frames) {
    const g = groundAlong(ctx, F);
    const front = F.i === 15;
    // brick storeys 1-3 with white-framed three-light windows
    if (front) {
      // left section 0..12.4 and right section 24.6..L; the white entry tower stands between
      for (const [u0, u1] of [[0, 12.4], [24.6, F.L]]) {
        const sub = lineFrame(F.P(u0, 0, 0)[0], F.P(u0, 0, 0)[2], F.dx, F.dz, u1 - u0, F.nx, F.nz);
        punchedFacade(kit, sub, { y0: SINK, y1: y(14.6), zones, rows, bay: 4.1, winW: 2.4, margin: 0.9, sill: 'sandstone', frame: 'paint_white', glazing: window3, ground: g.avg });
      }
    } else {
      punchedFacade(kit, F, { y0: SINK, y1: y(14.6), zones, rows, bay: 4.1, winW: 2.4, margin: 0.9, minLen: 3.2, sill: 'sandstone', frame: 'paint_white', glazing: window3, ground: g.avg });
    }
    // top storey: recessed ribbon glazing under a thin projecting roof plate, with sunshade louvres
    const topCols = F.L > 2.5 ? [[0.35, F.L - 0.35]] : [];
    kit.punched(F, {
      y0: y(14.6), y1: EAVE, zones: [{ to: 1e9, mat: 'metal_panel' }], cols: topCols, rows: [[y(14.9), y(18.7)]], depth: 0.7,
      fill: (FF, c0, c1, r0, r1, d) => kit.glazing(FF, c0, c1, r0, r1, d, { glass: 'glass_curtain', frame: 'metal_panel', mullU: 1.6, transoms: [y(17.4)], fw: 0.07 }),
    });
    if (F.L > 2.5) {
      kit.obox('metal_panel', F, 0, F.L, y(17.5), y(17.58), -0.1, 1.0, '');
      for (let q = 1; q <= 3; q++) kit.obox('metal_panel', F, 0.1, F.L - 0.1, y(17.6) + q * 0.22, y(17.6) + q * 0.22 + 0.04, 0.35, 0.95, '');
    }
    kit.obox('metal_panel', F, -1.3, F.L + 1.3, ROOF, EAVE + 0.1, -0.4, 1.3, '');
    kit.band('sandstone', F, y(14.0), y(14.6), 0.06);
  }
  kit.slab('roof_membrane', fp, ROOF - 0.05);
  kit.roofGear(fp, ROOF - 0.05, { count: 10, seed: 80, maxH: 2.2, mat: 'metal_panel', dark: 'metal_dark', edge: 5 });

  // ---------- south front features ----------
  const F = frames.find((f) => f.i === 15);
  if (F) {
    const g = groundAlong(ctx, F).avg;
    // white panel entry tower, 0.7 m proud, one storey higher than the roof plate
    const T0 = 12.4, T1 = 24.6, pr = 0.7, tTop = EAVE + 1.2;
    const tf = lineFrame(F.P(T0, 0, pr)[0], F.P(T0, 0, pr)[2], F.dx, F.dz, T1 - T0, F.nx, F.nz);
    punchedFacade(kit, tf, {
      y0: SINK, y1: tTop, zones: [{ to: 1e9, mat: 'paint_white' }], rows: [[g + 0.2, y(4.3)], [y(5.6), y(8.8)], [y(10.1), y(13.3)], [y(14.6), y(18.4)]],
      cols: [[1.0, 5.6], [6.5, 11.2]], frame: 'metal_panel', sill: null,
      glazing: (ci, ri, w) => (ri === 0 ? { mullU: w / 3, transoms: [y(3.2)], fw: 0.08 } : { mullU: w / 4, transoms: [], fw: 0.07 }),
    });
    kit.obox('paint_white', F, T0, T0 + 0.02, SINK, tTop, 0, pr, 'kfr'); // tower returns
    kit.obox('paint_white', F, T1 - 0.02, T1, SINK, tTop, 0, pr, 'kfl');
    kit.obox('metal_panel', F, T0 - 1.0, T1 + 1.0, tTop - 0.05, tTop + 0.35, -1, pr + 1.6, ''); // tower roof plate
    kit.slab('roof_membrane', [F.P(T0, 0, 0), F.P(T1, 0, 0), F.P(T1, 0, pr), F.P(T0, 0, pr)].map((p) => [p[0], p[2]]), tTop - 0.06);
    // entrance canopy
    kit.obox('metal_panel', tf, 0.6, T1 - T0 - 0.6, y(4.5), y(4.75), 0, 2.4, '');
    // the two wide cantilevered canopies at second-floor level, on slim white posts
    for (const [c0, c1] of [[1.0, 12.0], [25.0, F.L + 0.5]]) {
      const cy = y(8.6); // at the third-floor slab, as in the photo
      kit.obox('paint_white', F, c0, c1, cy, cy + 0.38, 0, 3.4, '');
      kit.obox('metal_panel', F, c0 + 0.1, c1 - 0.1, cy - 0.02, cy, 0.1, 3.3, 'k');
      const posts = Math.max(2, Math.round((c1 - c0) / 5.5) + 1);
      for (let q = 0; q < posts; q++) {
        const u = c0 + 0.4 + ((c1 - c0 - 0.8) * q) / (posts - 1);
        const p = F.P(u, 0, 3.0);
        const gy = ctx.heightAt(p[0], p[2]);
        kit.obox('paint_white', F, u - 0.13, u + 0.13, gy - 0.3, cy, 2.87, 3.13, 'b');
      }
    }
    // white vertical fins on the right section, full brick height
    for (const [c0] of windowCols(F.L - 24.6, { bay: 4.1, winW: 2.4, margin: 0.9 })) {
      const u = 24.6 + c0 - 0.45;
      kit.obox('paint_white', F, u - 0.18, u + 0.18, g, y(19.2), 0, 0.32, 'k');
    }
  }
  // the east end facing the street (e17) also carries the fins and the name panel area as plain white
  // the cantilevered metal bay window at the south-west corner (photo, left end), floors 2-3, with louvres on top
  const W = frames.find((f) => f.i === 13);
  if (W) {
    const c = W.L / 2, y0 = y(5.4), y1 = y(13.6);
    kit.obox('metal_panel', W, c - 1.8, c + 1.8, y0, y1, -0.2, 1.5, 'f');
    const o = W.P(c - 1.8, 0, 1.5);
    const BF = lineFrame(o[0], o[2], W.dx, W.dz, 3.6, W.nx, W.nz);
    kit.punched(BF, { y0, y1, zones: [{ to: 1e9, mat: 'metal_panel' }], cols: [[0.3, 3.3]], rows: [[y(6.0), y(8.6)], [y(10.4), y(13.0)]], depth: 0.25,
      fill: (FF, c0, c1, r0, r1, d) => kit.glazing(FF, c0, c1, r0, r1, d, { glass: 'glass', frame: 'paint_white', mullU: 1.0, fw: 0.06 }) });
    for (let q = 0; q < 5; q++) kit.obox('metal_panel', W, c - 2.2, c + 2.2, y1 + 0.1 + q * 0.2, y1 + 0.14 + q * 0.2, 0.2 - q * 0.12, 1.9 - q * 0.05, '');
  }
  const E = frames.find((f) => f.i === 17);
  if (E) {
    kit.obox('paint_white', E, E.L - 1.2, E.L, groundAlong(ctx, E).avg, y(19.2), 0, 0.3, 'k');
    // the name in cream letters on the brick, upper right of the photo
    kit.sign(E, E.L - 8.2, E.L - 1.6, y(8.85), y(10.25), ['JOE CROWLEY', 'STUDENT UNION'], { color: '#efe6d2', w: 0.03 }); // on the brick band between window rows
  }

  const rec = classicColliders(ctx, classic);
  drawColliderSteps(kit, rec, fp, 'concrete', { ctx });
  return kit.build(resolve);
}
