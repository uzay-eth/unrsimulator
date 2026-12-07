// Place search helpers (type-ahead over api.places).
import { norm } from './util.js';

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
 * One row per place. Matches the main name and every aka; the name wins ties.
 * Returns [{ place, aka }]: aka is the alias text that matched when the main name did not (for a small subtitle), else null.
 */
export function runSearchRows(entries, query, limit) {
  const q = norm(query).trim();
  if (!q) return entries.slice(0, limit).map((e) => ({ place: e.place, aka: null }));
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
  return scored.slice(0, limit).map((s) => ({ place: s[1].place, aka: s[2] }));
}

/** Same as runSearchRows, places only. */
export function runSearch(entries, query, limit) { return runSearchRows(entries, query, limit).map((r) => r.place); }
