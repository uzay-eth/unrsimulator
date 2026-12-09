// Place search helpers (type-ahead over api.places) and campus-first map ordering (quick win #9).
import { norm } from './util.js';
import { DEPARTMENTS } from '../../shared/academics.js';

const KIND_LABEL = {
  building: 'Building', poi: 'Point of interest', lawn: 'Lawn', water: 'Water', pitch: 'Sports field', parking: 'Parking',
  garden: 'Garden', wood: 'Woods', paved: 'Plaza', playground: 'Playground', track: 'Track', scrub: 'Open space',
  cemetery: 'Cemetery', construction: 'Construction', sand: 'Sand', sports_centre: 'Sports centre', stadium: 'Stadium', area: 'Area',
};
const KIND_COLOR = {
  building: '#6f9bd6', poi: '#f2b34c', lawn: '#7fbf68', water: '#5aaee0', pitch: '#7fbf68', parking: '#9aa0aa',
  garden: '#7fbf68', wood: '#5fa05a', stadium: '#d98b73', sports_centre: '#d98b73', paved: '#c8bfa9', playground: '#e0a84e', track: '#d98b73',
};
export const kindLabel = (k) => KIND_LABEL[k] || (k ? k[0].toUpperCase() + k.slice(1).replace(/_/g, ' ') : 'Place');
export const kindColor = (k) => KIND_COLOR[k] || '#9aa0aa';

export function prepSearch(places) {
  return (places || []).filter((p) => p && p.name).map((p) => ({
    place: p, n: norm(p.name), k: norm(kindLabel(p.kind) + ' ' + (p.kind || '')),
    aka: (Array.isArray(p.aka) ? p.aka : []).filter((x) => typeof x === 'string' && x.trim()).map((x) => ({ text: x, n: norm(x) })),
  }));
}

// score of one query token against one normalised string (lower is better), or -1
function tokScore(n, t) {
  if (n.startsWith(t)) return 0;
  if (n.includes(' ' + t) || n.includes('-' + t)) return 1;
  if (n.includes(t)) return 2;
  return -1;
}

/**
 * One row per place, with its score. Matches the main name and every aka; the name wins ties.
 * Returns [{ place, aka, score }]: aka is the alias text that matched when the main name did not (for a small
 * subtitle), else null.
 */
export function runSearchRowsScored(entries, query, limit) {
  const q = norm(query).trim();
  if (!q) return entries.slice(0, limit).map((e) => ({ place: e.place, aka: null, score: 0 }));
  const toks = q.split(/\s+/);
  const scored = [];
  for (const e of entries) {
    // best way to match all tokens with the main name, and with each alias on its own
    const cands = [{ n: e.n, aka: null, bonus: 0 }, ...e.aka.map((a) => ({ n: a.n, aka: a.text, bonus: 0.5 }))];
    let best = null;
    for (const c of cands) {
      let score = c.bonus, ok = true;
      for (const t of toks) { const s = tokScore(c.n, t); if (s < 0) { ok = false; break; } score += s; }
      if (ok) { if (c.n === q) score -= 2; if (!best || score < best.score) best = { score, aka: c.aka }; }
    }
    if (!best) { // type words like "building" or "lawn": kind match on top of a name match for the rest
      let score = 0, ok = true;
      for (const t of toks) { const s = tokScore(e.n, t); if (s >= 0) score += s; else if (e.k.includes(t)) score += 4; else { ok = false; break; } }
      if (ok) best = { score, aka: null };
    }
    if (best) scored.push([best.score, e, best.aka]);
  }
  scored.sort((a, b) => a[0] - b[0] || (a[1].n < b[1].n ? -1 : 1));
  return scored.slice(0, limit).map((s) => ({ place: s[1].place, aka: s[2], score: s[0] }));
}

/**
 * One row per place. Matches the main name and every aka; the name wins ties.
 * Returns [{ place, aka }]: aka is the alias text that matched when the main name did not (for a small subtitle), else null.
 */
export function runSearchRows(entries, query, limit) {
  return runSearchRowsScored(entries, query, limit).map(({ place, aka }) => ({ place, aka }));
}

/** Same as runSearchRows, places only. */
export function runSearch(entries, query, limit) { return runSearchRows(entries, query, limit).map((r) => r.place); }

// ---- campus-first ordering (quick win #9) -----------------------------------------------------------------------

/** Key UNR campus landmarks pinned into tier 1 by name. */
export const CAMPUS_LANDMARK_NAMES = Object.freeze([
  'The Quad', 'John Mackay', 'Morrill Hall', 'Mackay Mines', 'Mathewson-IGT Knowledge Center',
  'Joe Crowley Student Union', 'Manzanita Lake', 'Argenta Hall', 'Mackay Stadium', 'Lawlor Events Center',
  'Fleischmann Planetarium', 'E. L. Wiegand Fitness Center', 'William N Pennington Student Achievement Center',
  'Church Fine Arts',
]);

const DEPT_REFS = new Set(DEPARTMENTS.map((d) => d.buildingRef).filter(Boolean));
const DEPT_NAMES = new Set(DEPARTMENTS.flatMap((d) => [d.place, d.building].filter(Boolean)).map((n) => norm(n)));
const LANDMARK_NAMES = new Set(CAMPUS_LANDMARK_NAMES.map((n) => norm(n)));

function pointInPoly(ring, x, z) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Map tier of a place: 0 = active quest target, 1 = campus landmark / class-department building / Quad
 * attraction or professor, 2 = other on-campus place (inside the campus polygon or a `campus` building),
 * 3 = off-campus POI. ctx = { campusPoly, buildingsById, departmentPlaces, departmentRefs, activeQuestPlace }.
 */
export function placeTier(p, ctx = {}) {
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) return 3;
  const aq = ctx.activeQuestPlace || null;
  if (aq) {
    const pNorm = norm(p.name || '');
    if (aq.ref && p.ref && aq.ref === p.ref) return 0;
    if (aq.name && pNorm === norm(aq.name)) return 0;
    if (Array.isArray(aq.names) && aq.names.some((n) => n && pNorm === norm(n))) return 0;
    if (Number.isFinite(aq.x) && Number.isFinite(aq.z) && Math.hypot(aq.x - p.x, aq.z - p.z) < 12) return 0;
  }
  if (p.quadFunId || p.profId) return 1;
  const nm = norm(p.name || '');
  const deptNames = ctx.departmentPlaces || DEPT_NAMES;
  if ((deptNames && deptNames.has && deptNames.has(nm)) || DEPT_NAMES.has(nm)) return 1;
  if (p.ref && ((ctx.departmentRefs && ctx.departmentRefs.has && ctx.departmentRefs.has(p.ref)) || DEPT_REFS.has(p.ref))) return 1;
  if (LANDMARK_NAMES.has(nm)) return 1;
  const poly = ctx.campusPoly;
  if (Array.isArray(poly) && poly.length > 2 && pointInPoly(poly, p.x, p.z)) return 2;
  const b = p.ref && ctx.buildingsById && typeof ctx.buildingsById.get === 'function' ? ctx.buildingsById.get(p.ref) : null;
  if (b && b.campus === true) return 2;
  return 3;
}

/** True for any on-campus place (tiers 0-2); false for off-campus POIs. */
export function isCampusPlace(p, ctx = {}) { return placeTier(p, ctx) <= 2; }

/** True for a class/department building (one of DEPARTMENTS), by name or building ref. */
export function isClassPlace(p, ctx = {}) {
  if (!p || p.quadFunId || p.profId) return false;
  const nm = norm(p.name || '');
  const deptNames = ctx.departmentPlaces || DEPT_NAMES;
  if ((deptNames && deptNames.has && deptNames.has(nm)) || DEPT_NAMES.has(nm)) return true;
  return !!(p.ref && ((ctx.departmentRefs && ctx.departmentRefs.has && ctx.departmentRefs.has(p.ref)) || DEPT_REFS.has(p.ref)));
}

/** Copy of `places` ordered campus-first: tier, then alphabetical (quest target pinned first). */
export function orderMapPlaces(places, ctx = {}) {
  return [...(places || [])].filter(Boolean).sort((a, b) => {
    const t = placeTier(a, ctx) - placeTier(b, ctx);
    if (t) return t;
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
}

/**
 * Partitioned search rows for the full map (quick win #9): with an empty query, campus entries first (ordered
 * by tier, then alphabetical) and the off-campus POIs collapsed (returned separately via offCount); with a
 * query, ALL places searched at once, campus matches preferred on equal score.
 * -> { rows: [{place, aka, score}], campusCount, offCount, grouped }
 */
export function partitionSearchRows(entries, query, limit, ctx, offExpanded = false) {
  const lim = limit || 8;
  if (!ctx) return { rows: runSearchRowsScored(entries, query, lim), campusCount: 0, offCount: 0, grouped: false };
  const q = norm(query || '').trim();
  if (!q) {
    const ordered = orderMapPlaces((entries || []).map((e) => e.place), ctx);
    const campus = ordered.filter((p) => isCampusPlace(p, ctx));
    const off = ordered.filter((p) => !isCampusPlace(p, ctx));
    const visible = offExpanded ? [...campus, ...off] : campus;
    return {
      rows: visible.map((p) => ({ place: p, aka: null, score: 0 })),
      campusCount: campus.length,
      offCount: off.length,
      grouped: true,
    };
  }
  const scored = runSearchRowsScored(entries, q, (entries || []).length || lim);
  scored.sort((a, b) => a.score - b.score
    || (isCampusPlace(a.place, ctx) ? 0 : 1) - (isCampusPlace(b.place, ctx) ? 0 : 1)
    || String(a.place.name || '').localeCompare(String(b.place.name || '')));
  const rows = scored.slice(0, lim);
  const offCount = rows.filter((r) => !isCampusPlace(r.place, ctx)).length;
  return { rows, campusCount: rows.length - offCount, offCount, grouped: true };
}
