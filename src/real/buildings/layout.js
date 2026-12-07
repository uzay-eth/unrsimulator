// Facade layout shared by both levels. planBuilding() decides, per footprint edge, the bay grid, the window rectangles
// and the doors; the far shell sends those numbers to the shader (which paints the same rectangles) and the near level
// cuts the same rectangles into the wall. openings() below is the JS twin of the shader's facade() function.
import { MODE } from './style.js';
import { ihash, polyArea, inside } from './util.js';

export const DOOR = { none: -1, glazed: 0, house: 1, garage: 2, roll: 3, shop: 4, wood: 5 };

// window rectangle(s) of storey s in bay `bay`, in edge coordinates (x along the edge from its start, y above base)
// returns [] or a list of [x0, x1, y0, y1]
export function windowRects(e, st, bay, s) {
  const mode = e.mode;
  if (mode === MODE.blank || mode === 0) return [];
  const fl = s === 0 ? 0 : st.gh + (s - 1) * st.sh;
  let sill = st.sill, head = st.head;
  if (s === 0) {
    if (mode === MODE.storefront) { sill = 0.45; head = st.gh - 1.0; }
    else if (mode === MODE.parking || mode === MODE.clerestory || mode === MODE.curtain) { sill = st.sill; head = st.head + (st.gh - st.sh); }
    else { head = Math.min(st.head + (st.gh - st.sh), st.gh - 0.45); }
  }
  if (fl + head > st.topY + 1e-4) return [];
  if (mode === MODE.house && ihash(bay, s, e.seed) < (e.doors.length ? 0 : st.skip)) return []; // the street side keeps every window
  const bx0 = e.u0 + bay * e.bw + (e.bw - e.ww) / 2;
  const ww = s === 0 && mode === MODE.storefront ? e.bw - 0.25 : e.ww;
  const x0 = e.u0 + bay * e.bw + (e.bw - ww) / 2, x1 = x0 + ww;
  // doors replace the ground-storey window they overlap
  if (s === 0) for (const d of e.doors) if (d.kind >= 0 && x1 > d.u - d.w / 2 - 0.35 && x0 < d.u + d.w / 2 + 0.35) return [];
  if (mode === MODE.paired && !(s === 0 && false)) {
    const g = 0.3, half = (ww - g) / 2;
    return [[bx0, bx0 + half, fl + sill, fl + head], [bx0 + half + g, bx0 + ww, fl + sill, fl + head]];
  }
  return [[x0, x1, fl + sill, fl + head]];
}

export function storeyCount(st) {
  let n = 1;
  while (st.gh + (n - 1) * st.sh < st.topY && n < 80) n++;
  return n;
}

// all openings of an edge: windows (with bay/storey ids) and doors
export function openings(e, st) {
  const out = [];
  if (e.nb > 0) {
    const ns = storeyCount(st);
    for (let s = 0; s < ns; s++) {
      for (let bay = 0; bay < e.nb; bay++) {
        for (const r of windowRects(e, st, bay, s)) out.push({ x0: r[0], x1: r[1], y0: r[2], y1: r[3], kind: 'win', bay, s });
      }
    }
  }
  for (const d of e.doors) {
    if (d.kind < 0) continue;
    out.push({ x0: d.u - d.w / 2, x1: d.u + d.w / 2, y0: d.y, y1: d.y + d.h, kind: 'door', door: d });
  }
  return out;
}

export function doorSize(kind) {
  switch (kind) {
    case DOOR.glazed: return [2.4, 2.7];
    case DOOR.shop: return [1.9, 2.5];
    case DOOR.house: return [0.95, 2.1];
    case DOOR.garage: return [4.9, 2.2];
    case DOOR.roll: return [3.6, 3.6];
    case DOOR.wood: return [1.9, 2.8];
    default: return [1, 2.1];
  }
}

// edges of one ring with outward normals and a bay grid each
function ringEdges(b, ring, isHole, st, idx, edgeBase) {
  const out = [];
  const n = ring.length;
  const sg = polyArea(ring) >= 0 ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n];
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (L < 0.05) continue;
    const tx = (q[0] - p[0]) / L, tz = (q[1] - p[1]) / L;
    let nx = tz * sg, nz = -tx * sg;
    // check against the solid: a point just outside must not be inside the footprint (or must be inside a hole)
    const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
    const probe = (k) => { const x = mx + nx * k, z = mz + nz * k; const inFp = inside(b.fp, x, z) && !(b.holes || []).some((h) => inside(h, x, z)); return inFp; };
    if (probe(0.3) && !probe(-0.3)) { nx = -nx; nz = -nz; }
    const e = { p, q, L, tx, tz, nx, nz, hole: isHole, mode: st.mode, seed: ((idx * 37 + edgeBase + i) * 2654435761) & 0x7fff, doors: [], u0: 0, nb: 0, bw: st.bw, ww: st.ww };
    // bay grid: whole bays between end piers, centred on the edge
    const minL = st.mode === MODE.curtain || st.mode === MODE.ribbon ? 3.0 : st.ww + 2 * Math.min(st.endPier, 0.6);
    if (st.mode !== MODE.blank && L >= minL) {
      let nb = Math.floor((L - 2 * st.endPier) / st.bw);
      let bw = st.bw;
      if (nb < 1) { nb = 1; bw = Math.max(st.ww + 0.4, L - 2 * 0.5); }
      // stretch bays a little (max 12 %) so the rhythm fills the wall instead of leaving wide blank ends
      const fill = (L - 2 * st.endPier) / (nb * bw);
      if (fill > 1 && fill < 1.12) bw *= fill;
      e.nb = nb; e.bw = bw; e.ww = Math.min(st.ww, bw - 0.3); e.u0 = (L - nb * bw) / 2;
      if (st.mode === MODE.ribbon || st.mode === MODE.curtain || st.mode === MODE.parking) e.ww = Math.min(bw - (st.mode === MODE.parking ? 0.55 : 0.1), st.ww);
    }
    out.push(e);
  }
  return out;
}

// env: { heightAt(x,z), pathDist(x,z,max), roadDist(x,z,max) }
export function planBuilding(b, idx, st, env) {
  const edges = ringEdges(b, b.fp, false, st, idx, 0);
  let eb = edges.length;
  for (const h of b.holes || []) { const he = ringEdges(b, h, true, st, idx, eb); eb += he.length; edges.push(...he); }
  placeDoors(b, st, edges, env);
  return edges;
}

function doorKindFor(st) {
  switch (st.door) {
    case 'glazed': return DOOR.glazed;
    case 'shop': return DOOR.shop;
    case 'house': return DOOR.house;
    case 'garage': return DOOR.garage;
    case 'roll': return DOOR.roll;
    case 'wood': return DOOR.wood;
    default: return DOOR.none;
  }
}

// a door where people would enter: the outer edge facing the nearest footpath (campus) or street (town)
function placeDoors(b, st, edges, env) {
  const kind = doorKindFor(st);
  if (kind === DOOR.none || !env) return;
  const wallH = st.wallTop ?? b.eave - b.base;
  if (wallH < 2.3) return;
  const campus = st.arch === 'hall' || st.arch === 'lab' || st.arch === 'residence' || st.arch === 'pavilion' || st.arch === 'church';
  const dist = campus ? env.pathDist : env.roadDist;
  const maxD = campus ? 30 : 45;
  const [dw, dh] = doorSize(kind);
  let best = null;
  for (const e of edges) {
    if (e.hole || e.L < dw + 1.2) continue;
    for (const f of [0.25, 0.5, 0.75]) {
      let u = e.L * f;
      // centre the door on a bay so it replaces a column of windows cleanly
      if (e.nb > 0) { const bay = Math.max(0, Math.min(e.nb - 1, Math.round((u - e.u0) / e.bw - 0.5))); u = e.u0 + (bay + 0.5) * e.bw; }
      u = Math.max(dw / 2 + 0.5, Math.min(e.L - dw / 2 - 0.5, u));
      const x = e.p[0] + e.tx * u, z = e.p[1] + e.tz * u;
      const ox = x + e.nx * 2.0, oz = z + e.nz * 2.0;
      if (inside(b.fp, ox, oz)) continue;
      const d = dist ? dist(ox, oz, maxD) : maxD;
      const score = d - Math.min(e.L, 40) * 0.06 + Math.abs(f - 0.5) * 2;
      if (d < maxD && (!best || score < best.score)) best = { score, e, u, x, z };
    }
  }
  if (!best && st.arch !== 'house' && st.arch !== 'utility' && st.arch !== 'shop') return;
  if (!best) {
    // houses always get a front door: longest outer edge
    let le = null; for (const e of edges) if (!e.hole && (!le || e.L > le.L)) le = e;
    if (!le || le.L < dw + 1.2) return;
    best = { e: le, u: le.L / 2, x: le.p[0] + le.tx * le.L / 2, z: le.p[1] + le.tz * le.L / 2 };
  }
  const gy = env.heightAt(best.x + best.e.nx * 0.8, best.z + best.e.nz * 0.8);
  const y = Math.max(0, Math.min(1.5, gy - b.base));
  if (y + 2.0 > wallH - 0.15) return; // no room for a door under the eave
  const e = best.e;
  let dkind = kind, w = dw, h = dh;
  if (st.arch === 'utility' && kind === DOOR.garage && e.L < 5.6) { dkind = DOOR.house; [w, h] = doorSize(DOOR.house); }
  if (h + y > st.gh - 0.2 && st.arch !== 'utility') h = Math.max(1.9, st.gh - 0.4 - y);
  if (h + y > wallH - 0.2) h = Math.max(1.8, wallH - 0.3 - y);
  e.doors.push({ u: best.u, w, h, y, kind: dkind });
  // a house with a long street edge gets an attached garage door on that edge too
  if (st.arch === 'house' && e.L > 11 && wallH > 2.6 + y) {
    const [gw, gh] = doorSize(DOOR.garage);
    const left = best.u > e.L / 2;
    const gu = left ? gw / 2 + 0.8 : e.L - gw / 2 - 0.8;
    if (Math.abs(gu - best.u) > gw / 2 + w / 2 + 0.8) e.doors.push({ u: gu, w: gw, h: Math.min(gh, wallH - 0.5 - y), y, kind: DOOR.garage });
  }
  // shops: the storefront edge gets a second entrance on long fronts
  if (st.arch === 'shop' && e.L > 24) {
    const u2 = best.u > e.L / 2 ? e.L * 0.2 : e.L * 0.8;
    let uu = u2; if (e.nb > 0) { const bay = Math.max(0, Math.min(e.nb - 1, Math.round((u2 - e.u0) / e.bw - 0.5))); uu = e.u0 + (bay + 0.5) * e.bw; }
    if (Math.abs(uu - best.u) > w + 2) e.doors.push({ u: uu, w, h, y, kind: dkind });
  }
}
