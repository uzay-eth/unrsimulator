// Rules by kind of building. What the data says (kind, name, campus flag, levels, wall height, footprint area, lidar roof
// form) picks an archetype; a per-building seed varies it inside the real palette so neighbours never match.
//
// Window modes (shared with the shader, material.js):
//   1 punched  2 paired  3 ribbon  4 curtain wall  5 storefront ground + punched above  6 parking deck openings
//   7 house (punched, some bays blank)  8 industrial clerestory  9 no windows (bands only)
import { L } from './layers.js';
import { hash, rng, seedOf, polyArea } from './util.js';

export const MODE = { punched: 1, paired: 2, ribbon: 3, curtain: 4, storefront: 5, parking: 6, house: 7, clerestory: 8, blank: 9 };

const HOUSE = new Set(['house', 'residential', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'static_caravan']);
const UTILITY = new Set(['garage', 'garages', 'shed', 'hut', 'kiosk', 'service', 'storage_tank', 'greenhouse', 'barn', 'stable']);
const OPEN = new Set(['roof', 'carport']);
const RES_NAMES = /\b(hall|residence|living learning|housing)\b/i;
const RES_KNOWN = /argenta|nye|canada|juniper|sierra hall|peavine|great basin|living learning|manzanita|lincoln hall|artemesia/i;
const LAB_NAMES = /medic|health|lab|science|engineer|physics|chem|bio|research|institute|pennington|clinic|molecular|pediatric|laborator|computer|heat plant/i;
const PARK_NAMES = /parking/i;

// window schedule class (night.js table in the shader): 0 other, 1 academic, 2 dorm, 3 apartments, 4 house
export function scheduleClass(arch) {
  return { residence: 2, apartment: 3, house: 4, hall: 1, lab: 1, office: 1, pavilion: 1, shop: 0, industrial: 0, utility: 0, open: 0, church: 0, tower: 3, parking: 0 }[arch] ?? 0;
}

export function archetype(b) {
  const name = b.name || '';
  const wallH = b.eave - b.base;
  const area = Math.abs(polyArea(b.fp));
  if (b.kind === 'parking' || PARK_NAMES.test(name)) return wallH > 6 ? 'parking' : 'office';
  if (OPEN.has(b.kind)) return 'open';
  if (UTILITY.has(b.kind)) return 'utility';
  if (b.kind === 'church') return 'church';
  if (b.campus || ['university', 'college', 'school', 'dormitory'].includes(b.kind)) {
    if (b.kind === 'dormitory' || (b.kind === 'apartments') || (name && RES_KNOWN.test(name))) return 'residence';
    if (wallH < 5.5 && area < 350) return 'pavilion';
    if (LAB_NAMES.test(name)) return 'lab';
    if (!name && wallH < 8) return hash(b.id + 'p') < 0.5 ? 'pavilion' : 'office';
    return hash(b.id + 'm') < 0.18 ? 'lab' : 'hall';
  }
  if (b.kind === 'hospital') return 'lab';
  if (HOUSE.has(b.kind)) return 'house';
  if (b.kind === 'apartments') return wallH > 16 ? 'tower' : 'apartment';
  if (b.kind === 'hotel') return wallH > 16 ? 'tower' : 'apartment';
  if (b.kind === 'retail' || b.kind === 'commercial') return wallH > 16 ? 'tower' : 'shop';
  if (['office', 'civic', 'public', 'fire_station', 'school'].includes(b.kind)) return wallH > 20 ? 'tower' : 'office';
  if (['industrial', 'warehouse'].includes(b.kind)) return 'industrial';
  if (RES_NAMES.test(name)) return 'apartment';
  // 'yes' and the rest: size decides
  if (wallH > 20) return 'tower';
  if (area < 260 && wallH < 8) return 'house';
  if (area > 1500 && wallH < 9) return 'industrial';
  return hash(b.id + 'y') < 0.55 ? 'shop' : 'office';
}

// palettes (sRGB 0-255 tints multiplied onto the photographed albedo; near white keeps the photo's own colour)
const WHITEISH = [[255, 255, 255], [250, 246, 240], [244, 246, 250], [255, 250, 242]];
const STUCCO_TINTS = [[255, 250, 238], [246, 232, 210], [236, 222, 200], [226, 214, 196], [212, 206, 196], [236, 228, 214], [222, 210, 186], [240, 236, 226], [214, 200, 178], [205, 208, 200]];
const SIDING_TINTS = [[248, 246, 240], [232, 226, 210], [214, 220, 214], [226, 214, 190], [236, 222, 196], [214, 196, 168], [210, 214, 216], [236, 230, 214], [222, 206, 180]];
const TRIM_HOUSE = [[250, 250, 246], [244, 240, 230], [92, 84, 74], [236, 232, 222]];
const DOOR_TINTS = [[120, 40, 34], [40, 56, 70], [60, 70, 56], [240, 238, 230], [90, 62, 42], [30, 30, 32]];
const ROOF_HOUSE = [[225, 225, 228], [200, 198, 196], [180, 176, 172], [212, 206, 200]];

function pick(r, arr) { return arr[Math.floor(r() * arr.length) % arr.length]; }
function jitter(r, c, a = 10) { return c.map((v) => Math.max(0, Math.min(255, Math.round(v + (r() - 0.5) * 2 * a)))); }

export function styleFor(b) {
  const arch = archetype(b);
  const r = rng(seedOf(b.id + 'style'));
  const wallH = b.eave - b.base;
  const pitched = b.roof === 'gabled' || b.roof === 'hipped' || b.roof === 'pyramid';
  const s = {
    arch, cls: scheduleClass(arch),
    wall: L.brick, trim: L.castStone, base: L.granite, glass: L.glass, roof: L.membrane,
    wallTint: [255, 255, 255], trimTint: [255, 255, 255], baseTint: [255, 255, 255], roofTint: [255, 255, 255],
    frameLayer: L.metalDark, frameTint: [255, 255, 255], doorLayer: L.metalDark, doorTint: [255, 255, 255],
    gh: 4.2, sh: 3.9, sill: 0.95, head: 3.0, bw: 3.4, ww: 1.5, mode: MODE.punched, endPier: 1.2,
    plinth: 0.9, belt: false, cornice: null, parapet: 0.7, lintel: 'stone', sillKind: 'stone', recess: 0.16,
    door: 'glazed', units: 1, wear: 0.35, skip: 0, gableRoof: false,
  };
  switch (arch) {
    case 'hall': {
      // collegiate red brick: cast-stone base, sills, heads, belt course and cornice (Thompson, Mack, Palmer, Leifson)
      s.wall = r() < 0.55 ? L.brick : L.historicBrick;
      s.wallTint = jitter(r, [236, 222, 214], 10);
      s.trimTint = jitter(r, [255, 250, 240], 8);
      s.gh = 4.3 + r() * 0.5; s.sh = 3.9 + r() * 0.4;
      s.bw = 3.2 + r() * 0.9; s.ww = 1.35 + r() * 0.45; s.sill = 0.85 + r() * 0.2; s.head = s.sh - 0.75 - r() * 0.25;
      s.mode = r() < 0.25 ? MODE.paired : MODE.punched;
      if (s.mode === MODE.paired) s.ww = Math.min(s.bw - 0.9, 2.3 + r() * 0.4);
      s.plinth = 0.9 + r() * 0.6; s.belt = r() < 0.7; s.cornice = { h: 0.45 + r() * 0.25, out: 0.22 + r() * 0.12 };
      s.parapet = 0.6 + r() * 0.5; s.frameLayer = r() < 0.5 ? L.metalDark : L.paint; s.frameTint = s.frameLayer === L.paint ? [244, 242, 234] : [255, 255, 255];
      s.base = r() < 0.6 ? L.castStone : L.granite; s.roof = pitched ? (r() < 0.5 ? L.slate : L.seamMetal) : (r() < 0.6 ? L.membrane : L.gravel);
      s.recess = 0.2 + r() * 0.06;
      break;
    }
    case 'lab': {
      // modern campus: brick with metal panel, ribbon or curtain glazing, heavy rooftop plant (Davidson, Pennington, SEM)
      s.wall = r() < 0.6 ? L.brick : r() < 0.5 ? L.buffBrick : L.precast;
      s.wallTint = jitter(r, [255, 250, 246], 10);
      s.gh = 4.6 + r() * 0.6; s.sh = 4.2 + r() * 0.4;
      const m = r();
      s.mode = m < 0.45 ? MODE.ribbon : m < 0.58 ? MODE.curtain : MODE.punched;
      s.bw = s.mode === MODE.ribbon ? 1.5 + r() * 0.3 : s.mode === MODE.curtain ? 1.5 + r() * 0.2 : 3.0 + r() * 0.8;
      s.ww = s.mode === MODE.punched ? 1.5 + r() * 0.5 : s.bw - 0.1;
      s.sill = s.mode === MODE.curtain ? 0.1 : 0.95; s.head = s.mode === MODE.curtain ? s.sh - 0.1 : s.sh - 1.15;
      s.endPier = s.mode === MODE.curtain ? 1.8 : 1.5;
      s.glass = s.mode === MODE.curtain ? L.curtain : L.glass;
      s.trim = L.metalPanel; s.base = r() < 0.5 ? L.precast : L.concrete; s.plinth = 0.6 + r() * 0.5;
      s.cornice = { h: 0.9 + r() * 0.5, out: 0.05, metal: true }; s.parapet = 0.9 + r() * 0.6;
      s.lintel = s.mode === MODE.punched && r() < 0.6 ? 'stone' : 'none'; s.sillKind = s.lintel === 'stone' ? 'stone' : 'metal'; s.units = 2.4; s.recess = 0.14; s.frameLayer = L.metalDark;
      if (s.lintel === 'stone') s.trim = L.castStone;
      s.roof = L.membrane; s.wear = 0.2;
      break;
    }
    case 'residence': {
      // residence towers: red brick slabs, cream precast bands, punched room windows in pairs (Argenta, Nye, Canada)
      s.wall = L.brick; s.wallTint = jitter(r, [255, 246, 240], 8);
      s.trim = L.castStone; s.trimTint = jitter(r, [255, 250, 238], 6);
      s.gh = 3.6; s.sh = 2.85 + r() * 0.2; s.bw = 3.4 + r() * 0.5; s.ww = 1.1 + r() * 0.3; s.sill = 0.9; s.head = 2.25;
      s.mode = r() < 0.5 ? MODE.paired : MODE.punched; if (s.mode === MODE.paired) s.ww = Math.min(s.bw - 1.0, 2.0 + r() * 0.3);
      s.plinth = 0.7; s.belt = true; s.cornice = { h: 0.6, out: 0.12 }; s.parapet = 0.8; s.lintel = 'band'; s.sillKind = 'stone';
      s.base = L.castStone; s.roof = L.membrane; s.recess = 0.12; s.frameLayer = L.paint; s.frameTint = [236, 232, 222];
      break;
    }
    case 'pavilion': {
      s.wall = r() < 0.5 ? L.brick : r() < 0.5 ? L.buffBrick : L.cmu; s.wallTint = jitter(r, [255, 250, 244], 10);
      s.gh = Math.max(3.0, Math.min(4.2, wallH - 0.6)); s.sh = s.gh; s.bw = 3.0 + r() * 1.0; s.ww = 1.4 + r() * 0.5; s.sill = 0.9; s.head = s.gh - 0.7;
      s.mode = r() < 0.6 ? MODE.punched : MODE.ribbon; if (s.mode === MODE.ribbon) { s.bw = 1.6; s.ww = 1.5; s.head = s.gh - 0.9; }
      s.plinth = 0.5; s.cornice = { h: 0.35, out: 0.08, metal: true }; s.parapet = 0.5; s.lintel = 'none'; s.sillKind = 'metal';
      s.base = L.concrete; s.roof = pitched ? L.seamMetal : L.membrane; s.units = 0.6; s.recess = 0.1;
      break;
    }
    case 'office': {
      const m = r();
      s.wall = m < 0.3 ? L.precast : m < 0.55 ? L.stucco : m < 0.8 ? L.brick : L.concrete;
      s.wallTint = s.wall === L.stucco ? pick(r, STUCCO_TINTS) : jitter(r, [252, 248, 244], 12);
      s.gh = 4.0 + r() * 0.4; s.sh = 3.6 + r() * 0.3; s.mode = r() < 0.5 ? MODE.ribbon : MODE.punched;
      s.bw = s.mode === MODE.ribbon ? 1.6 + r() * 0.3 : 3.0 + r() * 0.6; s.ww = s.mode === MODE.ribbon ? s.bw - 0.1 : 1.5 + r() * 0.4;
      s.sill = 0.9; s.head = s.sh - 1.0; s.trim = L.precast; s.base = L.concrete; s.plinth = 0.5;
      s.cornice = { h: 0.5, out: 0.06, metal: r() < 0.5 }; s.parapet = 0.7; s.lintel = 'none'; s.sillKind = 'metal'; s.recess = 0.1;
      s.glass = r() < 0.4 ? L.curtain : L.glass; s.units = 1.2;
      break;
    }
    case 'shop': {
      const m = r();
      s.wall = m < 0.35 ? L.stucco : m < 0.6 ? L.brick : m < 0.8 ? L.cmu : L.precast;
      s.wallTint = s.wall === L.stucco ? pick(r, STUCCO_TINTS) : jitter(r, [252, 248, 244], 12);
      s.gh = Math.min(Math.max(3.6, wallH - 0.7), 4.6); s.sh = 3.4 + r() * 0.3; s.mode = MODE.storefront;
      s.bw = 2.6 + r() * 0.8; s.ww = s.bw - 0.25; s.sill = 0.95; s.head = s.sh - 0.9;
      s.trim = r() < 0.5 ? L.metalDark : L.precast; s.trimTint = s.trim === L.metalDark ? pick(r, [[255, 255, 255], [190, 60, 50], [60, 90, 120], [70, 90, 70]]) : [255, 255, 255];
      s.base = L.concrete; s.plinth = 0.45; s.cornice = { h: 0.45, out: 0.1 }; s.parapet = 0.9 + r() * 0.5; s.lintel = 'none'; s.sillKind = 'metal';
      s.door = 'shop'; s.recess = 0.1; s.units = 1; s.wear = 0.45;
      break;
    }
    case 'apartment': {
      const m = r();
      s.wall = m < 0.55 ? L.stucco : m < 0.8 ? L.siding : L.brick;
      s.wallTint = s.wall === L.stucco ? pick(r, STUCCO_TINTS) : s.wall === L.siding ? pick(r, SIDING_TINTS) : jitter(r, [252, 246, 240], 10);
      s.gh = 2.9; s.sh = 2.8; s.bw = 3.6 + r() * 0.8; s.ww = 1.2 + r() * 0.4; s.sill = 0.95; s.head = 2.2; s.mode = MODE.punched;
      s.trim = L.paint; s.trimTint = pick(r, TRIM_HOUSE); s.base = L.concrete; s.plinth = 0.35; s.cornice = null; s.parapet = 0.5;
      s.lintel = 'trim'; s.sillKind = 'trim'; s.frameLayer = L.paint; s.frameTint = [240, 238, 232]; s.recess = 0.08; s.door = 'house';
      s.doorTint = pick(r, DOOR_TINTS); s.roof = pitched ? L.shingle : L.membrane; s.roofTint = pick(r, ROOF_HOUSE); s.gableRoof = true; s.units = 0.4;
      break;
    }
    case 'house': {
      const m = r();
      s.wall = m < 0.62 ? L.stucco : m < 0.86 ? L.siding : L.brick;
      s.wallTint = s.wall === L.stucco ? pick(r, STUCCO_TINTS) : s.wall === L.siding ? pick(r, SIDING_TINTS) : jitter(r, [250, 240, 232], 14);
      s.gh = 2.8 + r() * 0.2; s.sh = 2.7; s.bw = 2.4 + r() * 1.0; s.ww = 1.2 + r() * 0.6; s.sill = 0.9 + r() * 0.15; s.head = 2.15; s.mode = MODE.house;
      s.endPier = 0.8; s.skip = 0.12 + r() * 0.18;
      s.trim = L.paint; s.trimTint = pick(r, TRIM_HOUSE); s.base = L.concrete; s.plinth = 0.3; s.cornice = null; s.parapet = 0;
      s.lintel = 'trim'; s.sillKind = 'trim'; s.frameLayer = L.paint; s.frameTint = pick(r, [[246, 244, 238], [246, 244, 238], [90, 80, 70]]);
      s.recess = 0.07; s.door = 'house'; s.doorTint = pick(r, DOOR_TINTS);
      s.roof = r() < 0.9 ? L.shingle : L.clayTile; s.roofTint = s.roof === L.shingle ? pick(r, ROOF_HOUSE) : [255, 255, 255]; s.gableRoof = true; s.units = 0; s.wear = 0.25;
      break;
    }
    case 'industrial': {
      const m = r();
      s.wall = m < 0.4 ? L.corrugated : m < 0.75 ? L.cmu : L.precast;
      s.wallTint = s.wall === L.corrugated ? pick(r, [[250, 250, 250], [214, 220, 226], [236, 226, 206], [200, 210, 200]]) : jitter(r, [250, 246, 240], 10);
      s.gh = Math.max(3, wallH); s.sh = s.gh; s.bw = 4 + r() * 2; s.ww = 2.4; s.sill = Math.max(1.2, wallH - 2.4); s.head = Math.max(2.2, wallH - 1.2);
      s.mode = wallH > 5 ? MODE.clerestory : MODE.blank; s.trim = L.metalDark; s.base = L.concrete; s.plinth = 0.6; s.cornice = { h: 0.3, out: 0.05, metal: true };
      s.parapet = 0.4; s.lintel = 'none'; s.sillKind = 'none'; s.door = 'roll'; s.roof = pitched ? L.seamMetal : L.membrane; s.units = 0.8; s.wear = 0.6;
      break;
    }
    case 'utility': {
      s.wall = r() < 0.5 ? L.siding : r() < 0.5 ? L.cmu : L.corrugated; s.wallTint = s.wall === L.siding ? pick(r, SIDING_TINTS) : jitter(r, [248, 244, 238], 10);
      s.mode = MODE.blank; s.plinth = 0.2; s.cornice = null; s.parapet = 0; s.door = b.kind === 'garage' || b.kind === 'garages' ? 'garage' : 'house';
      s.doorTint = pick(r, DOOR_TINTS); s.trim = L.paint; s.trimTint = pick(r, TRIM_HOUSE); s.roof = pitched ? L.shingle : L.membrane; s.roofTint = pick(r, ROOF_HOUSE); s.units = 0; s.wear = 0.5;
      s.gh = Math.max(2.4, wallH); s.sh = s.gh; s.base = L.concrete; s.gableRoof = false;
      break;
    }
    case 'open': {
      // canopies and carports: slender posts and a fascia; the opening shows the shade under the roof
      s.wall = L.concrete; s.mode = wallH > 2.6 ? MODE.parking : MODE.blank; s.plinth = 0; s.cornice = null; s.parapet = 0; s.door = null; s.units = 0;
      s.trim = L.metalDark; s.roof = L.seamMetal; s.gh = wallH; s.sh = wallH; s.bw = 5.4 + r() * 1.0; s.ww = s.bw - 0.3; s.endPier = 0.15;
      s.sill = 0.02; s.head = wallH - 0.45; s.lintel = 'none'; s.sillKind = 'none'; s.recess = 0;
      break;
    }
    case 'church': {
      s.wall = r() < 0.5 ? L.stucco : L.brick; s.wallTint = s.wall === L.stucco ? pick(r, STUCCO_TINTS) : jitter(r, [252, 244, 238], 8);
      s.gh = Math.min(wallH - 1, 6); s.sh = s.gh; s.bw = 4.0; s.ww = 1.2; s.sill = 1.4; s.head = Math.max(2.5, s.gh - 1.0); s.mode = MODE.punched;
      s.plinth = 0.6; s.cornice = { h: 0.4, out: 0.15 }; s.parapet = 0.5; s.roof = pitched ? L.shingle : L.membrane; s.door = 'wood'; s.doorLayer = L.woodDoor;
      break;
    }
    case 'parking': {
      // open decks (Whalen, Sierra Street, West Stadium): precast slab edges, low barrier walls, columns, cars inside
      // UNR decks: brick-clad spandrels on buff precast columns (Whalen, Sierra Street), or plain precast
      if (r() < 0.6) { s.wall = L.brick; s.wallTint = jitter(r, [240, 230, 224], 8); s.trim = L.precast; s.trimTint = [255, 246, 228]; }
      else { s.wall = L.precast; s.wallTint = jitter(r, [252, 246, 234], 6); s.trim = L.precast; }
      s.base = L.concrete;
      const decks = Math.max(1, Math.round(wallH / 3.1)); s.gh = wallH / decks; s.sh = s.gh;
      s.bw = 8.2 + r() * 0.8; s.ww = s.bw - 0.55; s.sill = 1.05; s.head = s.sh - 0.4; s.mode = MODE.parking; s.endPier = 0.6;
      s.plinth = 0; s.cornice = null; s.parapet = 0; s.lintel = 'none'; s.sillKind = 'none'; s.door = null; s.units = 0; s.recess = 0; s.wear = 0.55;
      s.roof = L.concrete;
      break;
    }
    case 'tower': {
      const m = r();
      s.wall = m < 0.35 ? L.precast : m < 0.6 ? L.concrete : m < 0.8 ? L.stucco : L.brick;
      s.wallTint = s.wall === L.stucco ? pick(r, STUCCO_TINTS) : jitter(r, [252, 248, 244], 10);
      s.gh = 4.5; s.sh = 3.0 + r() * 0.4; s.mode = r() < 0.5 ? MODE.ribbon : r() < 0.5 ? MODE.curtain : MODE.punched;
      s.bw = s.mode === MODE.punched ? 3.0 : 1.6; s.ww = s.mode === MODE.punched ? 1.4 : s.bw - 0.1; s.sill = s.mode === MODE.curtain ? 0.1 : 0.9;
      s.head = s.mode === MODE.curtain ? s.sh - 0.1 : s.sh - 0.8; s.glass = s.mode === MODE.curtain ? L.curtain : L.glass; s.trim = L.metalPanel;
      s.base = L.granite; s.plinth = 1.0; s.cornice = { h: 1.0, out: 0.05, metal: true }; s.parapet = 1.0; s.lintel = 'none'; s.sillKind = 'metal'; s.units = 1.5;
      break;
    }
  }
  // levels from the data win over the archetype's storey height
  if (b.levels && b.levels > 0 && arch !== 'parking') {
    const avail = wallH - (pitched ? 0.3 : s.parapet + 0.3);
    const per = avail / b.levels;
    if (per > 2.5 && per < 6) { s.sh = per; s.gh = per; s.head = Math.min(s.head, per - 0.45); if (s.mode === MODE.curtain) s.head = per - 0.1; }
  }
  // the top of the window grid: below the parapet/cornice for flat roofs, below the eave for pitched ones
  s.topY = wallH - (pitched ? 0.35 : Math.max(0.5, s.parapet + 0.25) + (s.cornice ? s.cornice.h * 0.6 : 0));
  if (arch === 'parking' || arch === 'open') s.topY = wallH - 0.399;
  if (wallH < 2.6) s.mode = MODE.blank;
  // nothing on campus is brand new: weathering scales with the kind of building, varied per building
  const wearBase = { hall: 0.55, residence: 0.5, lab: 0.35, pavilion: 0.45, parking: 0.6, industrial: 0.65, shop: 0.5, house: 0.4, apartment: 0.45, utility: 0.55 }[arch] ?? s.wear;
  s.wear = Math.min(1, Math.max(s.wear, wearBase) * (0.65 + r() * 0.7));
  return s;
}
