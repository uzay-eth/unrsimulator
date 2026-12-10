// Campus Guide: where an answer points (docs/designs/campus-guide.md section 2). Pure: no three.js, no DOM.
// resolve(key) -> { x, z, name, ref? } | null for the keys of shared/campus-guide.js CG_POINTER_KEYS.
// Lookups go through api.places first (the search list: it also holds what the Quad market, the broom stall and
// the attractions add), then engine.world.places; an exact name first, then an `aka` entry.
import { HUB_TREE, quadFrame, quadOutline } from '../../shared/quad-hub.js';

export const CG_PLACE_NAMES = Object.freeze({
  geology: 'Paul Laxalt Mineral Engineering', // the GEOL department building (src/year/academics DEPARTMENTS: geology)
  broom_master: 'Broom Master', // added to api.places by src/quadhub/broom-wire.js (VITE_QUADHUB + VITE_BROOM_UPGRADES)
  morrill: 'Morrill Hall',
  quad: 'The Quad',
});
export const CG_MARKET_NAME = 'The Quad Market';
export const CG_GREETER_NAME = 'Sage, the Campus Guide';
/** The Market keeper's id (src/quadhub/people.js): standing on the square only while the Quad market is installed. */
export const MARKET_KEEPER_ID = 'hub-market';

const lc = (s) => (typeof s === 'string' ? s.trim().toLowerCase() : '');
const usable = (p) => !!p && Number.isFinite(p.x) && Number.isFinite(p.z);

/** The first place called `name` (exact name in each list first, then an aka in each list). */
export function findPlace(name, lists) {
  const want = lc(name);
  if (!want) return null;
  const all = lists.filter(Array.isArray);
  for (const list of all) for (const p of list) if (usable(p) && lc(p.name) === want) return p;
  for (const list of all) for (const p of list) if (usable(p) && Array.isArray(p.aka) && p.aka.some((a) => lc(a) === want)) return p;
  return null;
}

/** Is the Quad market part of this page? Its keeper stands on the square only when src/quadhub installed it. */
export function marketInstalled(engine) {
  try {
    const list = engine?.npcs?.talkables?.();
    return Array.isArray(list) && list.some((t) => t && t.id === MARKET_KEEPER_ID);
  } catch { return false; }
}

/**
 * The resolver for one page. greeter(): Sage's spot { x, z } (or null).
 * -> resolve(key) -> { x, z, name, ref? } | null
 */
export function createPlaceResolver({ engine = null, api = null, greeter = () => null } = {}) {
  const lists = () => [api?.places, engine?.world?.places];
  const out = (p, name) => {
    const r = { x: p.x, z: p.z, name };
    if (typeof p.ref === 'string' && p.ref) r.ref = p.ref;
    return r;
  };
  return function resolve(key) {
    if (key === 'greeter') {
      const g = greeter();
      return usable(g) ? { x: g.x, z: g.z, name: CG_GREETER_NAME } : null;
    }
    if (key === 'market') {
      if (!marketInstalled(engine)) return null;
      // the middle of the market square (its tree), through the Quad's frame: 25 m from Sage, so the pin is not
      // cleared as reached at once (src/mmo/guide/pin.js PIN_ARRIVE_M)
      let p = null;
      try { const f = quadFrame(quadOutline(engine?.world)); p = f ? f.toWorld(HUB_TREE.lx, HUB_TREE.lz) : null; } catch { p = null; }
      return p && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? { x: p[0], z: p[1], name: CG_MARKET_NAME } : null;
    }
    const name = CG_PLACE_NAMES[key];
    if (!name) return null;
    const p = findPlace(name, lists());
    return p ? out(p, p.name || name) : null;
  };
}
