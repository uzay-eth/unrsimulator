// Near level: real depth. The wall is rebuilt with the facade's openings cut out (piers and spandrels), each opening gets
// reveals, glass or a door set back in it, a projecting sill and a head; the base course, belt course and cornice
// project from the wall; houses get eave overhangs; parking structures get decks (their parked cars are the instanced
// layer in src/real/cars). Uses the same layout (layout.js) and the same facade attributes as the shell, so the swap only adds depth.
import { L } from './layers.js';
import { MODE } from './style.js';
import { openings, DOOR } from './layout.js';
import { setFacade, creasePoints, insetRing } from './shell.js';

const WHITE = [255, 255, 255];

// wall of edge e with rectangular holes. Coordinates: x along the edge, y above base.
function wallWithHoles(g, b, e, ops, yBot, eaveRel, topAt) {
  const W = (x, y, d = 0) => [e.p[0] + e.tx * x + e.nx * d, b.base + y, e.p[1] + e.tz * x + e.nz * d];
  const n = [e.nx, 0, e.nz];
  if (b.foundationBottom !== undefined) yBot = Math.min(yBot, b.foundationBottom - b.base);
  const ys = new Set([yBot, eaveRel]);
  for (const o of ops) { if (o.y0 > yBot && o.y0 < eaveRel) ys.add(o.y0); if (o.y1 > yBot && o.y1 < eaveRel) ys.add(o.y1); }
  const Y = [...ys].sort((a, c) => a - c);
  for (let k = 0; k < Y.length - 1; k++) {
    const ya = Y[k], yb = Y[k + 1];
    if (yb - ya < 1e-4) continue;
    const act = ops.filter((o) => o.y0 <= ya + 1e-5 && o.y1 >= yb - 1e-5).sort((a, c) => a.x0 - c.x0);
    let x = 0;
    for (const o of act) {
      const x0 = Math.max(0, o.x0), x1 = Math.min(e.L, o.x1);
      if (x0 > x + 1e-4) g.quad(W(x, ya), W(x0, ya), W(x0, yb), W(x, yb), n);
      x = Math.max(x, x1);
    }
    if (e.L > x + 1e-4) g.quad(W(x, ya), W(e.L, ya), W(e.L, yb), W(x, yb), n);
  }
  // gable part above the eave: follows the roof line between crease points
  const ts = [0, ...creasePoints(e.p, e.q, e.model), 1];
  for (let k = 0; k < ts.length - 1; k++) {
    const a = ts[k] * e.L, c = ts[k + 1] * e.L;
    const pa = W(a, 0), pc = W(c, 0);
    const ta = topAt(pa[0], pa[2]) - b.base, tc = topAt(pc[0], pc[2]) - b.base;
    if (ta - eaveRel < 0.02 && tc - eaveRel < 0.02) continue;
    g.quad(W(a, eaveRel), W(c, eaveRel), W(c, Math.max(eaveRel, tc)), W(a, Math.max(eaveRel, ta)), n);
  }
}

// a projecting band along the whole edge (base course, belt, cornice) with gaps at doors
function band(g, b, e, y0, y1, out, gaps, ext = 0) {
  const W = (x, y, d) => [e.p[0] + e.tx * x + e.nx * d, b.base + y, e.p[1] + e.tz * x + e.nz * d];
  const segs = [];
  let x = -ext;
  for (const [a, c] of gaps.sort((p, q) => p[0] - q[0])) { if (a > x) segs.push([x, a]); x = Math.max(x, c); }
  if (e.L + ext > x) segs.push([x, e.L + ext]);
  for (const [a, c] of segs) {
    if (c - a < 0.05) continue;
    g.quad(W(a, y0, out), W(c, y0, out), W(c, y1, out), W(a, y1, out), [e.nx, 0, e.nz]);
    g.quad(W(a, y1, 0), W(c, y1, 0), W(c, y1, out), W(a, y1, out), [0, 1, 0]);
    if (y0 > 0.05) g.quad(W(a, y0, 0), W(c, y0, 0), W(c, y0, out), W(a, y0, out), [0, -1, 0]);
    // cut ends at door gaps
    if (a > -ext + 1e-3) g.quad(W(a, y0, 0), W(a, y0, out), W(a, y1, out), W(a, y1, 0), [-e.tx, 0, -e.tz]);
    if (c < e.L + ext - 1e-3) g.quad(W(c, y0, 0), W(c, y0, out), W(c, y1, out), W(c, y1, 0), [e.tx, 0, e.tz]);
  }
}

// box in edge coordinates: x0..x1 along, y0..y1 up, d0..d1 out from the wall plane (negative = into the wall)
function ebox(g, b, e, x0, x1, y0, y1, d0, d1, bottom = true) {
  const W = (x, y, d) => [e.p[0] + e.tx * x + e.nx * d, b.base + y, e.p[1] + e.tz * x + e.nz * d];
  const n = [e.nx, 0, e.nz];
  g.quad(W(x0, y0, d1), W(x1, y0, d1), W(x1, y1, d1), W(x0, y1, d1), n);
  g.quad(W(x0, y1, d0), W(x1, y1, d0), W(x1, y1, d1), W(x0, y1, d1), [0, 1, 0]);
  if (bottom) g.quad(W(x0, y0, d0), W(x1, y0, d0), W(x1, y0, d1), W(x0, y0, d1), [0, -1, 0]);
  g.quad(W(x0, y0, d0), W(x0, y0, d1), W(x0, y1, d1), W(x0, y1, d0), [-e.tx, 0, -e.tz]);
  g.quad(W(x1, y0, d0), W(x1, y0, d1), W(x1, y1, d1), W(x1, y1, d0), [e.tx, 0, e.tz]);
}

function opening(g, b, e, st, o, depth, protrusions, lite = false, frames = false) {
  const W = (x, y, d) => [e.p[0] + e.tx * x + e.nx * d, b.base + y, e.p[1] + e.tz * x + e.nz * d];
  const { x0, x1, y0, y1 } = o;
  const d = -depth;
  // reveals (in near-wall mode so the brick and bands continue into the opening)
  g.quad(W(x0, y0, 0), W(x0, y0, d), W(x0, y1, d), W(x0, y1, 0), [e.tx, 0, e.tz]);
  g.quad(W(x1, y0, 0), W(x1, y0, d), W(x1, y1, d), W(x1, y1, 0), [-e.tx, 0, -e.tz]);
  g.quad(W(x0, y1, 0), W(x1, y1, 0), W(x1, y1, d), W(x0, y1, d), [0, -1, 0]);
  if (o.kind === 'win') g.quad(W(x0, y0, 0), W(x1, y0, 0), W(x1, y0, d), W(x0, y0, d), [0, 1, 0]);
  // the pane / door leaf at the back of the opening
  const saveMode = g.mode;
  g.mode = (saveMode % 1000) + (o.kind === 'win' ? 2000 : 3000);
  g.quad(W(x0, y0, d), W(x1, y0, d), W(x1, y1, d), W(x0, y1, d), [e.nx, 0, e.nz]);
  g.mode = saveMode;
  if (o.kind === 'door' || lite) return;
  const saveL0 = g.layers, saveC0 = g.color, saveF0 = g.fac;
  if (frames && st.mode !== MODE.curtain) {
    // frame and mullions standing 5 cm proud of the glass (the painted frame stays underneath)
    const fw = 0.055, fd = d + 0.05;
    g.plain(st.frameLayer, st.frameTint);
    ebox(g, b, e, x0, x0 + fw, y0, y1, d, fd, false);
    ebox(g, b, e, x1 - fw, x1, y0, y1, d, fd, false);
    ebox(g, b, e, x0 + fw, x1 - fw, y1 - fw, y1, d, fd, true);
    ebox(g, b, e, x0 + fw, x1 - fw, y0, y0 + fw, d, fd, false);
    const w = x1 - x0, h = y1 - y0;
    if (w > 1.45) ebox(g, b, e, (x0 + x1) / 2 - 0.03, (x0 + x1) / 2 + 0.03, y0 + fw, y1 - fw, d, fd - 0.01, false);
    if (h > 1.9) { const ym = y0 + h * 0.72; ebox(g, b, e, x0 + fw, x1 - fw, ym - 0.03, ym + 0.03, d, fd - 0.01, true); }
  }
  g.layers = saveL0; g.color = saveC0; g.fac = saveF0; g.mode = saveMode;
  // sill and head
  const saveL = g.layers, saveC = g.color, saveF = g.fac;
  if (st.sillKind === 'stone' || st.sillKind === 'metal') {
    g.plain(st.sillKind === 'stone' ? (st.trim === L.metalPanel ? L.precast : st.trim) : L.metalDark, st.sillKind === 'stone' ? [245, 242, 236] : WHITE);
    const ext = st.sillKind === 'stone' ? 0.1 : 0.0;
    ebox(g, b, e, x0 - ext, x1 + ext, y0 - (st.sillKind === 'stone' ? 0.09 : 0.04), y0 + 0.015, d * 0.5, 0.06);
  } else if (st.sillKind === 'trim') {
    g.plain(L.paint, st.frameTint);
    ebox(g, b, e, x0 - 0.12, x1 + 0.12, y0 - 0.06, y0 + 0.015, d * 0.5, 0.05);
  }
  if (st.lintel === 'stone') {
    g.plain(st.trim === L.metalPanel ? L.precast : st.trim, [245, 242, 236]);
    ebox(g, b, e, x0 - 0.14, x1 + 0.14, y1, y1 + 0.3, -0.01, 0.025);
  } else if (st.lintel === 'trim') {
    g.plain(L.paint, st.frameTint);
    ebox(g, b, e, x0 - 0.1, x0, y0, y1 + 0.1, -0.01, 0.025, false);
    ebox(g, b, e, x1, x1 + 0.1, y0, y1 + 0.1, -0.01, 0.025, false);
    ebox(g, b, e, x0, x1, y1, y1 + 0.1, -0.01, 0.025, false);
  }
  g.layers = saveL; g.color = saveC; g.fac = saveF; g.mode = saveMode;
}

function entranceDressing(g, b, e, st, door, protrusions) {
  const saveL = g.layers, saveC = g.color, saveF = g.fac, saveM = g.mode;
  const x0 = door.u - door.w / 2, x1 = door.u + door.w / 2, top = door.y + door.h;
  const wallH = b.eave - b.base;
  if (door.kind === DOOR.glazed || door.kind === DOOR.shop || door.kind === DOOR.wood) {
    // canopy over the entrance
    const depth = door.kind === DOOR.shop ? 1.1 : 1.6;
    const cy = Math.min(top + 0.45, wallH - 0.5);
    g.plain(door.kind === DOOR.shop ? L.metalDark : L.metalPanel, door.kind === DOOR.shop ? st.trimTint : [236, 236, 232]);
    ebox(g, b, e, x0 - 0.8, x1 + 0.8, cy, cy + 0.22, 0, depth);
    protrusions.push(edgeRect(e, x0 - 0.8, x1 + 0.8, 0, depth, b.base + cy));
  } else if (door.kind === DOOR.house && st.arch === 'house' && (e.seed % 5) < 2 && e.L > door.w + 4 && top + 0.45 < (st.wallTop ?? wallH) - 0.05) {
    // covered front porch: slab, two posts, a shed roof against the wall
    const px0 = Math.max(0.2, x0 - 1.3), px1 = Math.min(e.L - 0.2, x1 + 1.3), depth = 1.8, ry = top + 0.4;
    g.plain(L.concrete, [236, 234, 230]);
    ebox(g, b, e, px0, px1, door.y - 0.4, door.y, 0, depth, false);
    protrusions.push(edgeRect(e, px0, px1, 0, depth, b.base + door.y));
    g.plain(L.paint, st.frameTint);
    ebox(g, b, e, px0 + 0.1, px0 + 0.24, door.y, ry, depth - 0.26, depth - 0.12, false);
    ebox(g, b, e, px1 - 0.24, px1 - 0.1, door.y, ry, depth - 0.26, depth - 0.12, false);
    ebox(g, b, e, px0, px1, ry - 0.2, ry, 0, depth, true); // beam + ceiling
    g.plain(st.roof, st.roofTint);
    const W = (x, y, d) => [e.p[0] + e.tx * x + e.nx * d, b.base + y, e.p[1] + e.tz * x + e.nz * d];
    const l = Math.hypot(0.35, depth + 0.15);
    g.quad(W(px0 - 0.1, ry + 0.35, 0), W(px1 + 0.1, ry + 0.35, 0), W(px1 + 0.1, ry, depth + 0.15), W(px0 - 0.1, ry, depth + 0.15), [e.nx * 0.35 / l, (depth + 0.15) / l, e.nz * 0.35 / l]);
    g.plain(L.metalDark, WHITE);
    ebox(g, b, e, x1 + 0.22, x1 + 0.36, door.y + 1.7, door.y + 1.98, 0, 0.12);
  } else if (door.kind === DOOR.house) {
    // stoop and porch light
    g.plain(L.concrete, [236, 234, 230]);
    ebox(g, b, e, x0 - 0.35, x1 + 0.35, door.y - 0.4, door.y, 0, 1.0, false);
    protrusions.push(edgeRect(e, x0 - 0.35, x1 + 0.35, 0, 1.0, b.base + door.y));
    g.plain(L.metalDark, WHITE);
    ebox(g, b, e, x1 + 0.22, x1 + 0.36, door.y + 1.7, door.y + 1.98, 0, 0.12);
  }
  g.layers = saveL; g.color = saveC; g.fac = saveF; g.mode = saveM;
}

function edgeRect(e, x0, x1, d0, d1, y) {
  const P = (x, d) => [e.p[0] + e.tx * x + e.nx * d, e.p[1] + e.tz * x + e.nz * d];
  return { ring: [P(x0, d0), P(x1, d0), P(x1, d1), P(x0, d1)], y };
}

// parking decks: slabs at every level (the parked cars along the openings are the instanced car layer, src/real/cars)
function parkingInterior(g, b, st) {
  const wallH = b.eave - b.base;
  const decks = Math.max(1, Math.round(wallH / st.sh));
  const inner = insetRing(b.fp, 0.32);
  const capAt = (y, up) => {
    // fan triangulation is fine for the mostly convex deck outlines; use the inset ring
    for (let i = 1; i < inner.length - 1; i++) {
      const A = [inner[0][0], y, inner[0][1]], B = [inner[i][0], y, inner[i][1]], C = [inner[i + 1][0], y, inner[i + 1][1]];
      g.tri(A, B, C, [0, up ? 1 : -1, 0]);
    }
  };
  if (st.arch === 'open') {
    g.plain(L.concrete, [170, 168, 165]);
    capAt(b.eave - 0.45, false);
    return;
  }
  for (let k = 0; k < decks; k++) {
    const y = b.base + k * st.sh;
    g.plain(L.concrete, [200, 198, 194]);
    capAt(y + 0.02, true);
    g.plain(L.concrete, [150, 148, 145]);
    capAt(y + st.sh - 0.36, false);
  }
}

// house eaves: soffit, fascia and a sloped overhang strip where the wall top is the eave
function eaves(g, b, e, st, roof) {
  const eaveRel = roof.eave - b.base;
  const pa = e.model.h(e.p[0], e.p[1]), pq = e.model.h(e.q[0], e.q[1]);
  if (Math.abs(pa - roof.eave) > 0.05 || Math.abs(pq - roof.eave) > 0.05) return;
  const o = 0.45, drop = 0.18;
  const W = (x, y, d) => [e.p[0] + e.tx * x + e.nx * d, b.base + y, e.p[1] + e.tz * x + e.nz * d];
  g.plain(L.paint, st.frameTint);
  g.quad(W(-o, eaveRel - drop - 0.2, o), W(e.L + o, eaveRel - drop - 0.2, o), W(e.L + o, eaveRel - drop, o), W(-o, eaveRel - drop, o), [e.nx, 0, e.nz]);
  g.quad(W(0, eaveRel - drop - 0.2, 0), W(e.L, eaveRel - drop - 0.2, 0), W(e.L + o, eaveRel - drop - 0.2, o), W(-o, eaveRel - drop - 0.2, o), [0, -1, 0]);
  g.plain(st.roof, st.roofTint);
  const nx = e.nx * drop, ny = o; const l = Math.hypot(drop, o);
  g.quad(W(0, eaveRel, 0), W(e.L, eaveRel, 0), W(e.L + o, eaveRel - drop, o), W(-o, eaveRel - drop, o), [e.nx * drop / l, o / l, e.nz * drop / l]);
}

export function buildNear(g, b, idx, st, plan, roof, opts = {}) {
  const lite = !!opts.lite;
  const protrusions = [];
  g.bld = [idx >= 0 ? -2 - idx : -1, st.cls]; // negative: never hidden; -2-idx lets the glass read the tile's shadow state
  const eaveRel = roof.eave - b.base;
  const topAt = (x, z) => roof.model.h(x, z);
  const wallH = b.eave - b.base;
  for (const e of plan) {
    e.model = roof.model;
    setFacade(g, b, e, st, 1000);
    const ops = openings(e, st).filter((o) => o.x1 - o.x0 > 0.2 && o.y1 - o.y0 > 0.2);
    wallWithHoles(g, b, e, ops, -1.0, eaveRel, topAt);
    const depthWin = st.mode === MODE.parking ? 0.3 : st.recess;
    for (const o of ops) {
      const depth = o.kind === 'door' ? (o.door.kind === DOOR.glazed || o.door.kind === DOOR.wood ? 0.45 : o.door.kind === DOOR.shop ? 0.3 : 0.14) : depthWin;
      if (st.mode === MODE.parking && o.kind === 'win') {
        // open deck: no pane, just the barrier top and slab edge reveals
        const W = (x, y, d) => [e.p[0] + e.tx * x + e.nx * d, b.base + y, e.p[1] + e.tz * x + e.nz * d];
        g.quad(W(o.x0, o.y0, 0), W(o.x0, o.y0, -depth), W(o.x0, o.y1, -depth), W(o.x0, o.y1, 0), [e.tx, 0, e.tz]);
        g.quad(W(o.x1, o.y0, 0), W(o.x1, o.y0, -depth), W(o.x1, o.y1, -depth), W(o.x1, o.y1, 0), [-e.tx, 0, -e.tz]);
        g.quad(W(o.x0, o.y1, 0), W(o.x1, o.y1, 0), W(o.x1, o.y1, -depth), W(o.x0, o.y1, -depth), [0, -1, 0]);
        if (o.y0 > 0.05) g.quad(W(o.x0, o.y0, 0), W(o.x1, o.y0, 0), W(o.x1, o.y0, -depth), W(o.x0, o.y0, -depth), [0, 1, 0]);
        continue;
      }
      opening(g, b, e, st, o, depth, protrusions, lite, !!opts.frames);
    }
    // inner faces of the wall thickness are never seen except through parking openings: back face of the barrier
    if (st.mode === MODE.parking) {
      const W = (x, y, d) => [e.p[0] + e.tx * x + e.nx * d, b.base + y, e.p[1] + e.tz * x + e.nz * d];
      const ns = Math.max(1, Math.round(wallH / st.sh));
      g.plain(L.concrete, [190, 188, 184]);
      for (let k = 0; k < ns; k++) {
        const fl = k * st.sh;
        g.quad(W(0, fl, -0.3), W(e.L, fl, -0.3), W(e.L, fl + st.sill, -0.3), W(0, fl + st.sill, -0.3), [-e.nx, 0, -e.nz]);
      }
      setFacade(g, b, e, st, 1000);
    }
    // projecting bands
    const gaps = e.doors.filter((d) => d.kind >= 0).map((d) => [d.u - d.w / 2, d.u + d.w / 2]);
    if (st.plinth > 0.05 && st.mode !== MODE.parking) {
      g.layers = [st.base, st.base, st.base, st.frameLayer];
      g.color = [255, 255, 255, g.color[3]];
      band(g, b, e, -1.0, st.plinth, 0.035, gaps.map(([a, c]) => [a, c]));
      setFacade(g, b, e, st, 1000);
    }
    if (st.belt && st.gh < wallH - 1 && !lite) {
      g.plain(st.trim, [245, 242, 236]);
      band(g, b, e, st.gh - 0.32, st.gh, 0.04, [], 0.04);
      setFacade(g, b, e, st, 1000);
    }
    if (st.cornice && !e.hole) {
      const cTop = wallH - (st.cornice.metal ? 0 : st.parapet);
      g.plain(st.cornice.metal ? L.metalPanel : st.trim, st.cornice.metal ? [232, 232, 230] : [245, 242, 236]);
      if (st.cornice.metal) band(g, b, e, cTop - st.cornice.h, cTop + 0.03, st.cornice.out, [], st.cornice.out);
      else {
        // stepped stone cornice: a deeper top course over a shallower bed course
        band(g, b, e, cTop - st.cornice.h, cTop - st.cornice.h * 0.45, st.cornice.out * 0.45, [], st.cornice.out * 0.45);
        band(g, b, e, cTop - st.cornice.h * 0.45, cTop, st.cornice.out, [], st.cornice.out);
      }
      setFacade(g, b, e, st, 1000);
    }
    if ((st.arch === 'house' || st.arch === 'apartment' || st.arch === 'utility') && (roof.model.regions || roof.skirt) && !e.hole) {
      eaves(g, b, e, st, roof);
      setFacade(g, b, e, st, 1000);
    }
    // corner boards on sided and stuccoed houses
    if (!lite && !e.hole && (st.arch === 'house' || st.arch === 'apartment' || st.arch === 'utility') && st.wall !== L.brick) {
      const top = eaveRel - 0.02;
      g.plain(L.paint, st.frameTint);
      ebox(g, b, e, 0, 0.12, st.plinth, top, 0, 0.025, false);
      ebox(g, b, e, e.L - 0.12, e.L, st.plinth, top, 0, 0.025, false);
      setFacade(g, b, e, st, 1000);
    }
    for (const d of e.doors) if (d.kind >= 0) entranceDressing(g, b, e, st, d, protrusions);
    // downspouts near the corners of long outer walls (halls, houses, apartments, shops)
    if (!lite && !e.hole && e.L > 9 && ['hall', 'house', 'apartment', 'shop', 'residence', 'utility'].includes(st.arch) && (e.seed & 3) !== 0) {
      const top = roof.eave - b.base - (st.arch === 'house' || st.arch === 'apartment' ? 0.2 : 0.4);
      const xs = (e.seed & 4) ? [0.35] : [e.L - 0.35];
      g.plain(st.arch === 'house' || st.arch === 'apartment' ? L.paint : L.metalDark, st.arch === 'house' || st.arch === 'apartment' ? st.frameTint : [210, 210, 210]);
      for (const x of xs) {
        if (e.doors.some((d) => Math.abs(d.u - x) < d.w / 2 + 0.4)) continue;
        ebox(g, b, e, x - 0.05, x + 0.05, -0.3, top, 0.02, 0.12, false);
        protrusions.push({ ...edgeRect(e, x - 0.05, x + 0.05, 0, 0.12, b.base), y: b.base - 0.3 });
      }
    }
    setFacade(g, b, e, st, 1000);
  }
  g.fac = null;
  if (st.mode === MODE.parking) parkingInterior(g, b, st);
  return protrusions;
}
