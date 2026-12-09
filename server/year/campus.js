// Server-side UNR campus geometry & anchor table for server/year authority.
// Reads public/data/world.json (building footprints, places) and the 10 scripted talkable NPC coordinates so the server
// can verify building discovery, quest arrivals, NPC talks, class attendance, and Level-5 department declaration
// without trusting client coordinates or grants.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { DEPARTMENTS } from '../../shared/academics.js';
import { hubMarketPlace, hubSpots, quadOutline } from '../../shared/quad-hub.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WATER_REACH_M = 34; // the First Year engine's 30 m from a lake's water, plus a margin
export const DEFAULT_WORLD_FILE = path.resolve(HERE, '../../public/data/world.json');

// The 10 scripted landmark NPCs from src/npc/talkables.js (ids + building refs / fallback positions).
const TALKABLE_ANCHORS = [
  { id: 'morrill-tour-guide', name: 'Clara', buildingId: 'w354410145', fallback: [151.5, 574.5], mode: 'morrill' },
  { id: 'mackay-geology-student', name: 'Devon', place: 'John Mackay', fallback: [127.6, 433.8], mode: 'statue' },
  { id: 'lake-groundskeeper', name: 'Hector', fallback: [47.5, 581.5], mode: 'fallback' },
  { id: 'psac-peer-tutor', name: 'Maya', buildingId: 'w404106339', fallback: [53.2, 353.0], mode: 'psac' },
  { id: 'kc-librarian', name: 'Nadia', buildingId: 'w354410128', fallback: [-11.0, -37.2], mode: 'kc' },
  { id: 'jcsu-barista', name: 'Sam', buildingId: 'w354410080', fallback: [3.2, -129.2], mode: 'jcsu' },
  { id: 'wiegand-fitness-instructor', name: 'Jordan', fallback: [-85.5, -92.5], mode: 'fallback' },
  { id: 'lawlor-ticket-taker', name: 'Tessa', fallback: [-141.5, -196.5], mode: 'fallback' },
  { id: 'planetarium-volunteer', name: 'Kenji', fallback: [-289.5, -303.5], mode: 'fallback' },
  { id: 'stadium-coach', name: 'Marcus', fallback: [-151.0, -349.5], mode: 'fallback' },
];

// All 21 campus landmarks (matching src/landmarks/index.js) with building ref + place fallback.
const LANDMARK_SPECS = [
  { id: 'morrill-hall', name: 'Morrill Hall', ref: 'w354410145', place: 'Morrill Hall' },
  { id: 'the-quad', name: 'The Quad', place: 'The Quad' },
  { id: 'mackay-mines', name: 'Mackay Mines', ref: 'w354410110', place: 'Mackay Mines' },
  { id: 'manzanita-lake', name: 'Manzanita Lake', place: 'Manzanita Lake' },
  { id: 'knowledge-center', name: 'Mathewson-IGT Knowledge Center', ref: 'w354410128', place: 'Mathewson-IGT Knowledge Center' },
  { id: 'student-union', name: 'Joe Crowley Student Union', ref: 'w354410080', place: 'Joe Crowley Student Union' },
  { id: 'mackay-stadium', name: 'Mackay Stadium', ref: 'w354410114', place: 'Mackay Stadium' },
  { id: 'lawlor-events-center', name: 'Lawlor Events Center', ref: 'w354410094', place: 'Lawlor Events Center' },
  { id: 'fleischmann-planetarium', name: 'Fleischmann Planetarium', ref: 'w354410066', place: 'Fleischmann Planetarium' },
  { id: 'pennington-sac', name: 'William N Pennington Student Achievement Center', ref: 'w404106339', place: 'William N Pennington Student Achievement Center' },
  { id: 'wiegand-fitness', name: 'E. L. Wiegand Fitness Center', ref: 'w499407239', place: 'E. L. Wiegand Fitness Center' },
  { id: 'lincoln-hall', name: 'Lincoln Hall', ref: 'w354410104', place: 'Lincoln Hall' },
  { id: 'manzanita-hall', name: 'Manzanita Hall', ref: 'w354410123', place: 'Manzanita Hall' },
  { id: 'mackay-science', name: 'Mackay Science', ref: 'w354410112', place: 'Mackay Science' },
  { id: 'frandsen-humanities', name: 'Frandsen Humanities', ref: 'w354410067', place: 'Frandsen Humanities' },
  { id: 'palmer-engineering', name: 'Palmer Engineering', ref: 'w354410162', place: 'Palmer Engineering' },
  { id: 'clark-administration', name: 'Clark Administration', ref: 'w354410043', place: 'Clark Administration' },
  { id: 'jones-center', name: 'Jones Center', ref: 'w354410085', place: 'Jones Center' },
  { id: 'thompson-building', name: 'Thompson Building', ref: 'w354410224', place: 'Thompson Building' },
  { id: 'virginia-street-gym', name: 'Virginia Street Gym', ref: 'w34047396', place: 'Virginia Street Gym' },
  { id: 'church-fine-arts', name: 'Church Fine Arts', ref: 'r5295041', place: 'Church Fine Arts' },
];

function bboxOf(fp) {
  let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  for (const [x, z] of fp) {
    if (x < minx) minx = x;
    if (x > maxx) maxx = x;
    if (z < minz) minz = z;
    if (z > maxz) maxz = z;
  }
  return { minx, maxx, minz, maxz, cx: (minx + maxx) / 2, cz: (minz + maxz) / 2 };
}

function pointInPoly(fp, x, z) {
  let inside = false;
  for (let i = 0, j = fp.length - 1; i < fp.length; j = i++) {
    const xi = fp[i][0], zi = fp[i][1];
    const xj = fp[j][0], zj = fp[j][1];
    const intersect = (zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointSegDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz;
  if (len2 <= 1e-9) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

/** Exact horizontal distance from (x, z) to a building polygon footprint (0 if inside). */
export function distToFootprint(fp, x, z) {
  if (!Array.isArray(fp) || fp.length < 3 || !Number.isFinite(x) || !Number.isFinite(z)) return Infinity;
  if (pointInPoly(fp, x, z)) return 0;
  let best = Infinity;
  for (let i = 0, j = fp.length - 1; i < fp.length; j = i++) {
    const d = pointSegDist(x, z, fp[j][0], fp[j][1], fp[i][0], fp[i][1]);
    if (d < best) best = d;
  }
  return best;
}

function resolveNpcPos(spec, byId, placeByName) {
  const b = spec.buildingId ? byId.get(spec.buildingId) : null;
  if (spec.mode === 'morrill' && b?.fp?.length) {
    let minz = Infinity, cx = 0;
    for (const [x, z] of b.fp) { cx += x; if (z < minz) minz = z; }
    return [cx / b.fp.length - 5.5, minz - 5.9];
  }
  if (spec.mode === 'statue') {
    const p = placeByName.get('john mackay');
    if (p) return [p.x + 3.4, p.z + 2.5];
  }
  if (spec.mode === 'psac' && b?.fp?.length) {
    let maxx = -Infinity, cz = 0;
    for (const [x, z] of b.fp) { cz += z; if (x > maxx) maxx = x; }
    return [maxx + 7.5, cz / b.fp.length - 2.0];
  }
  if (spec.mode === 'kc' && b?.fp?.length) {
    let minx = Infinity, cz = 0;
    for (const [x, z] of b.fp) { cz += z; if (x < minx) minx = x; }
    return [minx + 5.5 - 6.5, cz / b.fp.length + 25.0 + 2.6]; // on the plaza, out of the terrace plinth (src/npc/talkables.js)
  }
  if (spec.mode === 'jcsu' && b?.fp?.length) {
    let maxz = -Infinity, cx = 0;
    for (const [x, z] of b.fp) { cx += x; if (z > maxz) maxz = z; }
    return [cx / b.fp.length, maxz + 8.0];
  }
  return spec.fallback;
}

let cached = null;

/** Load campus geometry from world.json (or an injected world object for tests). */
export function loadYearCampus(worldOrPath = null) {
  if (!worldOrPath && cached) return cached;
  const world = typeof worldOrPath === 'object' && worldOrPath
    ? worldOrPath
    : JSON.parse(readFileSync(worldOrPath || DEFAULT_WORLD_FILE, 'utf8'));

  const byId = new Map();
  for (const b of world.buildings || []) {
    if (b && b.id && Array.isArray(b.fp) && b.fp.length >= 3) {
      byId.set(b.id, { ...b, box: bboxOf(b.fp) });
    }
  }

  const placeByName = new Map();
  const buildings = [];
  const seenBuilding = new Set();
  for (const p of world.places || []) {
    if (!p || typeof p.name !== 'string') continue;
    const key = p.name.toLowerCase();
    const b = p.ref ? byId.get(p.ref) : null;
    if (!placeByName.has(key) || (b && !placeByName.get(key).building)) {
      // a lake (Manzanita Lake, August's last stop): its water, which the First Year engine measures from (within 30 m)
      const water = p.kind === 'water'
        ? (world.areas || []).filter((a) => a && a.kind === 'water' && Array.isArray(a.ring) && a.ring.length >= 3 && (a.id === p.ref || a.name === p.name)).map((a) => a.ring)
        : [];
      placeByName.set(key, { ...p, building: b || null, water: water.length ? water : null });
    }
    if (p.kind === 'building' && p.ref && b && !seenBuilding.has(p.ref)) {
      seenBuilding.add(p.ref);
      const { minx, maxx, minz, maxz, cx, cz } = b.box;
      const r = Math.hypot(maxx - minx, maxz - minz) / 2 * 0.75 + 10;
      buildings.push({ id: p.ref, name: p.name, x: cx, z: cz, r, fp: b.fp, box: b.box });
    }
  }

  const landmarks = [];
  for (const lm of LANDMARK_SPECS) {
    const b = lm.ref ? byId.get(lm.ref) : null;
    const p = lm.place ? placeByName.get(lm.place.toLowerCase()) : null;
    if (b) {
      const { minx, maxx, minz, maxz, cx, cz } = b.box;
      landmarks.push({ id: lm.id, name: lm.name, x: cx, z: cz, r: Math.hypot(maxx - minx, maxz - minz) / 2 * 0.75 + 15 });
    } else if (p) {
      landmarks.push({ id: lm.id, name: lm.name, x: p.x, z: p.z, r: 28 });
    }
  }

  const departments = new Map();
  for (const d of DEPARTMENTS) {
    const b = (d.buildingRef && byId.get(d.buildingRef)) || placeByName.get(d.place.toLowerCase())?.building || null;
    const p = placeByName.get(d.place.toLowerCase()) || null;
    const fp = b?.fp || null;
    const box = b?.box || (p ? { minx: p.x - 10, maxx: p.x + 10, minz: p.z - 10, maxz: p.z + 10, cx: p.x, cz: p.z } : null);
    if (box) {
      departments.set(d.id, { dept: d, fp, box, x: box.cx, z: box.cz });
    }
  }

  // The Quad market (shared/quad-hub.js): nine of the ten characters also stand on the square, and a talk counts at
  // either place. A page opened before the market was released still shows them at their buildings and talks there;
  // both are fixed public places. A map without the lawn's outline has no square: the campus places only.
  const quadRing = quadOutline(world);
  const hub = hubSpots(quadRing);
  const hm = hubMarketPlace(quadRing);
  const hubMarket = hm ? Object.freeze({ x: hm.x, z: hm.z, r: hm.radius }) : null;
  const npcs = new Map();
  for (const spec of TALKABLE_ANCHORS) {
    const [x, z] = resolveNpcPos(spec, byId, placeByName);
    const entry = { id: spec.id, name: spec.name, x, z };
    const h = hub.get(spec.id);
    if (h) entry.hub = { x: h.x, z: h.z };
    npcs.set(spec.id, entry);
    npcs.set(spec.name.toLowerCase(), entry);
  }

  const api = {
    buildings,
    landmarks,
    departments,
    placeByName,
    npcs,
    hasHub: hub.size > 0,
    /** Where the Quad market stall and board stand ({ x, z, r }), or null without the lawn outline. */
    hubMarket,
    /** Where someone of the Quad market stands ({ x, z }), or null: an unknown id, or a map without the lawn. */
    hubSpot(id) { const h = hub.get(id); return h ? { x: h.x, z: h.z } : null; },
    buildingCount: buildings.length,
    landmarkCount: landmarks.length,
    npcCount: TALKABLE_ANCHORS.length,

    distanceToDepartment(deptId, x, z) {
      const entry = departments.get(deptId);
      if (!entry || !Number.isFinite(x) || !Number.isFinite(z)) return Infinity;
      if (entry.fp) return distToFootprint(entry.fp, x, z);
      return Math.hypot(x - entry.x, z - entry.z);
    },

    isAtDepartment(deptId, x, z, pad = 18) {
      return api.distanceToDepartment(deptId, x, z) <= pad;
    },

    nearestDepartment(x, z, maxPad = 18) {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
      let best = null, bestD = maxPad;
      for (const [id, entry] of departments) {
        const d = entry.fp ? distToFootprint(entry.fp, x, z) : Math.hypot(x - entry.x, z - entry.z);
        if (d <= bestD) { bestD = d; best = { dept: entry.dept, distance: d }; }
      }
      return best;
    },

    // extra: metres added to the radius and to the water's reach as well (the walk-deed band near the place)
    isAtPlace(placeName, radius, x, z, pad = 14, extra = 0) {
      if (typeof placeName !== 'string' || !Number.isFinite(x) || !Number.isFinite(z)) return false;
      const p = placeByName.get(placeName.toLowerCase());
      if (!p) return false;
      if (Math.hypot(x - p.x, z - p.z) <= (radius || 28) + extra) return true;
      // the First Year engine counts the lake within 30 m of its water (src/year/chapter/august.json, rule water): the
      // server counts the same reach, with a margin for the position it last heard
      if (p.water && p.water.some((ring) => distToFootprint(ring, x, z) <= WATER_REACH_M + extra)) return true;
      if (p.building?.fp) return distToFootprint(p.building.fp, x, z) <= pad;
      return false;
    },

    resolveNpc(npcIdOrName) {
      if (typeof npcIdOrName !== 'string' || !npcIdOrName) return null;
      return npcs.get(npcIdOrName) || npcs.get(npcIdOrName.toLowerCase()) || null;
    },

    isNearNpc(npcIdOrName, x, z, maxDist = 12) {
      const n = api.resolveNpc(npcIdOrName);
      if (!n || !Number.isFinite(x) || !Number.isFinite(z)) return false;
      if (Math.hypot(x - n.x, z - n.z) <= maxDist) return true;
      return !!n.hub && Math.hypot(x - n.hub.x, z - n.hub.z) <= maxDist;
    },
  };

  if (!worldOrPath) cached = api;
  return api;
}
