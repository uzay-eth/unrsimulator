// A modern campus block on a footprint: every edge gets a facade style, then parapet, roof and rooftop gear.
// Styles: 'punched' (brick with storey windows), 'bays' (storey-high curtain bays between brick piers),
// 'curtain' (full glass wall with mullion grid and spandrels), 'ribbon' (horizontal window bands), 'blank'.
import { edgeFrame, edgesOf } from './kit.js';
import { punchedFacade, parapet, partFrames, groundAlong } from './parts.js';

export function storeyLevels(y0, y1, n) {
  const h = (y1 - y0) / n; const out = [];
  for (let i = 0; i < n; i++) out.push(y0 + h * i);
  return { levels: out, h };
}

/**
 * opts: { y0 (wall bottom), floor (ground-floor level), top (parapet top), storeys, wall, trim, base, glass, frame,
 *         style(F) -> style string, roof: 'flat' | null, roofGear, parapetH, bandEvery, holes }
 */
export function modernBlock(kit, ctx, fp, o) {
  const { levels, h } = storeyLevels(o.floor, o.top - (o.parapetH ?? 1.2), o.storeys);
  const zones = [{ to: o.floor + 0.8, mat: o.base || 'concrete_precast' }, { to: 1e9, mat: o.wall || 'brick_red' }];
  const roofY = o.top - (o.parapetH ?? 1.2) + 0.4;
  const rows = levels.map((f, i) => [f + (i === 0 ? 0.9 : 0.85), f + h - 0.75]);
  const glazing = { glass: o.glass || 'glass', frame: o.frame || 'metal_panel' };
  const frames = partFrames(fp, fp);
  for (const hole of o.holes || []) {
    for (const e of edgesOf(hole)) frames.push({ ...edgeFrame({ ...e, nx: -e.nx, nz: -e.nz }), orig: true, hole: true });
  }
  for (const F of frames) {
    const style = (o.style && o.style(F)) || 'punched';
    const g = groundAlong(ctx, F).avg;
    const common = { y0: o.y0, y1: o.top, zones, ground: g };
    if (style === 'none') { /* the caller draws this face */ } else if (style === 'punched' || F.L < 3) {
      punchedFacade(kit, F, { ...common, rows, bay: o.bay || 3.4, winW: o.winW || 1.6, margin: 0.9, minLen: 3, sill: o.trim || 'sandstone', glazing: { ...glazing, mullU: (o.winW || 1.6) > 1.8 ? (o.winW || 1.6) / 2 : 0 } });
    } else if (style === 'ribbon') {
      punchedFacade(kit, F, { ...common, rows: rows.map(([a, b]) => [a + 0.2, b - 0.2]), cols: [[0.8, F.L - 0.8]], sill: o.trim || 'concrete', glazing: { ...glazing, mullU: 1.5 } });
    } else if (style === 'bays') {
      const n = Math.max(1, Math.round(F.L / 9.5)), bw = F.L / n, gw = Math.min(6.2, bw - 2.8);
      const cols = []; for (let q = 0; q < n; q++) { const c = bw * (q + 0.5); cols.push([c - gw / 2, c + gw / 2]); }
      const sp = levels.slice(1).map((f) => [f - 0.35, f + 0.35]);
      punchedFacade(kit, F, { ...common, cols, rows: [[o.floor + 0.6, o.top - (o.parapetH ?? 1.2) - 0.5]], depth: 0.3, ground: g - 2,
        glazing: { glass: 'glass_curtain', frame: 'metal_panel', mullU: 1.4, transoms: sp.flat(), spandrel: 'metal_panel', spandrelRows: sp, fw: 0.08, fd: 0.12 } });
    } else if (style === 'curtain') {
      const sp = levels.slice(1).map((f) => [f - 0.3, f + 0.3]);
      punchedFacade(kit, F, { ...common, cols: [[0.4, F.L - 0.4]], rows: [[Math.max(o.floor, g) + 0.1, o.top - 0.6]], depth: 0.25, ground: g - 2,
        glazing: { glass: 'glass_curtain', frame: 'metal_panel', mullU: 1.5, transoms: sp.flat(), spandrel: 'metal_panel', spandrelRows: sp, fw: 0.08, fd: 0.14 } });
    } else {
      kit.wall(o.wall || 'brick_red', F, 0, F.L, o.y0, o.top);
    }
    if (style !== 'curtain') {
      if (style === 'punched' || style === 'ribbon') kit.band(o.trim || 'sandstone', F, levels[1] - 0.2, levels[1] + 0.15, 0.07);
      parapet(kit, F, roofY, o.top, { coping: o.coping || 'concrete_precast' });
    } else {
      parapet(kit, F, roofY, o.top, { coping: 'metal_panel', proj: 0.12 });
    }
  }
  if (o.roof !== null) kit.slab('roof_membrane', fp, roofY, 1, o.holes || []);
  if (o.roofGear !== false) kit.roofGear(fp, roofY, { count: o.gearCount || 6, seed: o.seed || 3, maxH: 2.2, mat: 'metal_panel', dark: 'metal_dark', edge: 4 });
  return { levels, h, roofY, frames };
}

/** A flat canopy on round columns in front of an edge. */
export function canopy(kit, ctx, F, u0, u1, y, depth, { mat = 'metal_panel', cols = 2, colMat = 'metal_panel', r = 0.22 } = {}) {
  kit.obox(mat, F, u0, u1, y, y + 0.45, -0.1, depth, '');
  for (let q = 0; q < cols; q++) {
    const u = u0 + 1 + ((u1 - u0 - 2) * q) / Math.max(1, cols - 1);
    const p = F.P(u, 0, depth - 0.8);
    kit.cylinder(colMat, p[0], p[2], r, ctx.heightAt(p[0], p[2]) - 0.3, y, 14, '');
  }
}

/** A ground-floor entrance on a face: a stone surround, two pairs of lit glass doors with frames, a flat canopy. */
export function entrance(kit, ctx, F, u, { width = 4.4, height = 3.0, canopyDepth = 1.8, surround = 'concrete_precast' } = {}) {
  const p = F.P(u, 0, 1);
  const g = ctx.heightAt(p[0], p[2]);
  const u0 = u - width / 2, u1 = u + width / 2;
  kit.obox(surround, F, u0 - 0.45, u1 + 0.45, g - 0.3, g + height + 0.5, -0.02, 0.12, 'k');
  kit.wall('glass_lit', F, u0, u1, g, g + height, 0.13);
  for (let q = 0; q <= 4; q++) { const x = u0 + (width * q) / 4; kit.obox('metal_dark', F, x - 0.05, x + 0.05, g, g + height, 0.12, 0.2, 'k'); }
  kit.obox('metal_dark', F, u0, u1, g + height - 0.08, g + height, 0.12, 0.2, 'k');
  kit.obox('metal_dark', F, u0, u1, g + 1.0, g + 1.06, 0.12, 0.22, 'k'); // push bars
  kit.obox('metal_panel', F, u0 - 0.9, u1 + 0.9, g + height + 0.5, g + height + 0.78, 0, canopyDepth, '');
  kit.obox('concrete', F, u0 - 0.6, u1 + 0.6, g - 0.3, g + 0.12, 0.12, 1.6, 'k'); // landing
}
