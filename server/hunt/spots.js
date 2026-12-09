// Where things are to be found (docs/HUNT.md "Spots"). Deterministic from HUNT_SEED and the world: the same seed and
// the same public/data give the same table on every start. Server only: the table is never sent; clients get the
// spots near them one by one under per-connection tokens (server/hunt/index.js).
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { KINDS, SETS } from '../../shared/hunt.js';
import { DATA_DIR, pointInRing, resolveDataFile } from '../ambient/sim/world.js';
import { campus as simCampus } from '../ambient/sim/index.js';
import { stadiumStands, stadiumSurface, stadiumTopAt } from './stadium.js';
import { loadSolids } from './solids.js';

export const DEFAULT_SEED = 'unr-hunt-1';
export const COUNTS = { common: 40, rare: 6, setPieces: 5 };
const REACH_NODE_M = 40;   // a spot is at most this far (in a clear straight line) from the footpath graph
const MIN_GAP_M = 9;       // spots of any kind stay this far apart
const SAME_KIND_GAP_M = 14;

// The placement generator: HMAC-SHA256 keyed by the WHOLE seed, in counter mode (block n = HMAC(seed, domain || n)),
// each 32-byte block cut into four uniform 53-bit doubles. Nothing smaller than the seed determines a placement: a
// season's 256-bit private seed cannot be recovered from the spots a player sees (review N1: the old 32-bit FNV-1a +
// mulberry32 state was brute-forced from the five Quad pieces in seconds). Deterministic: the same seed gives the
// same stream on every start, so DEFAULT_SEED still gives one documented table for the free hunt and the tests.
export const RAND_DOMAIN = 'unr-hunt-spots/2';
export function seedRandom(seed) {
  const key = Buffer.from(String(seed), 'utf8');
  const ctr = Buffer.alloc(8);
  let n = 0, block = null, off = 32;
  return function rand() {
    if (off >= 32) {
      ctr.writeBigUInt64BE(BigInt(n++));
      block = createHmac('sha256', key).update(RAND_DOMAIN).update(ctr).digest();
      off = 0;
    }
    const hi = block.readUInt32BE(off) >>> 5, lo = block.readUInt32BE(off + 4) >>> 6; // 27 + 26 bits
    off += 8;
    return (hi * 67108864 + lo) / 9007199254740992;
  };
}

function loadTrees(world, dataDir) {
  try {
    const m = world.meta.trees;
    const b = readFileSync(resolveDataFile(dataDir, m.file));
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const out = [];
    for (let o = 0; o + 8 <= b.byteLength; o += m.stride || 8) {
      out.push({ x: dv.getInt16(o, true) / 10, z: dv.getInt16(o + 2, true) / 10, r: dv.getUint8(o + 5) * 0.1, conifer: dv.getUint8(o + 6) === 1 });
    }
    return out;
  } catch { return []; }
}

function distToRing(ring, x, z) {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[j], [bx, bz] = ring[i];
    const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L));
    best = Math.min(best, Math.hypot(ax + dx * t - x, az + dz * t - z));
  }
  return best;
}

/**
 * -> { seed, spots: [{id, kind, tier, set?, piece?, x, y, z, place, placeDist, node}], byId: Map, counts }
 * opts: { seed, campus, dataDir, solids (server/hunt/solids.js loadSolids()) }
 */
export function buildSpots({ seed = DEFAULT_SEED, campus, dataDir = DATA_DIR, solids = loadSolids() } = {}) {
  const C = campus || simCampus();
  const world = JSON.parse(readFileSync(path.join(dataDir, 'world.json'), 'utf8'));
  const trees = loadTrees(world, dataDir);
  const rand = seedRandom(seed);
  const R = (a, b) => a + (b - a) * rand();
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const ring = world.meta.campus;
  const onCampus = (x, z) => pointInRing(ring, x, z);
  const place = (n) => C.placeByName.get(n) || null;
  const spots = [];

  // walkable ground: not in (or within the wall margin of) a building, not in water, inside the campus, reachable in
  // a clear straight line from the largest connected footpath network, not up a bank much steeper than a path, and no
  // landmark solid (as the client builds it) at body height on the spot or within a body's radius of it
  const SOLID_R = 0.35;
  if (!solids?.count) throw new Error('buildSpots: no landmark solids (server/hunt/solids.js loadSolids)');
  const clearOfSolids = (x, y, z) => [[0, 0], [SOLID_R, 0], [-SOLID_R, 0], [0, SOLID_R], [0, -SOLID_R]].every(([dx, dz]) => !solids.solidIn(x + dx, z + dz, y + 0.3, y + 1.8));
  function ground(x, z, { campusOnly = true } = {}) {
    x = +x.toFixed(2); z = +z.toFixed(2); // the stored position (add() keeps 2 decimals) is the one checked
    if (campusOnly && !onCampus(x, z)) return null;
    if (C.blocked(x, z) || C.inside(x, z)) return null;
    const n = C.nearestNode(x, z, REACH_NODE_M);
    if (n < 0) return null;
    const nd = C.nodes[n];
    const d = Math.hypot(nd.x - x, nd.z - z);
    if (d > 0.3 && !C.segmentClear(nd.x, nd.z, x, z, 0.4)) return null;
    const y = C.heightAt(x, z);
    if (Math.abs(y - C.heightAt(nd.x, nd.z)) > 0.45 * d + 1.2) return null;
    if (!clearOfSolids(x, y, z)) return null;
    return { x, y, z, node: n };
  }
  const GAPS = { pebble: [6, 7] }; // the lake shore is short: pebbles may lie closer together
  function spaced(x, z, kind) {
    const [gap, same] = GAPS[kind] || [MIN_GAP_M, SAME_KIND_GAP_M];
    for (const s of spots) {
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < gap || (s.kind === kind && d < same)) return false;
    }
    return true;
  }
  function add(kind, tier, g, extra = {}) {
    spots.push({ kind, tier, x: +g.x.toFixed(2), y: +g.y.toFixed(2), z: +g.z.toFixed(2), node: g.node ?? -1, ...extra });
  }
  // take up to n spots from candidate generator gen() (returns {x, z} or null), at most tries attempts
  function fill(kind, tier, n, gen, { tries = 4000, extra, check = ground } = {}) {
    let got = 0;
    for (let i = 0; i < tries && got < n; i++) {
      const c = gen();
      if (!c || !spaced(c.x, c.z, kind)) continue;
      const g = check(c.x, c.z);
      if (!g) continue;
      add(kind, tier, g, typeof extra === 'function' ? extra(got) : extra);
      got++;
    }
    return got;
  }
  const near = (x, z, r0, r1) => { const a = R(0, Math.PI * 2), r = R(r0, r1); return { x: x + Math.cos(a) * r, z: z + Math.sin(a) * r }; };
  const liveOnCampus = C.live.filter((i) => onCampus(C.nodes[i].x, C.nodes[i].z));
  const nodeNear = () => { const n = C.nodes[liveOnCampus[Math.floor(rand() * liveOnCampus.length)]]; return near(n.x, n.z, 0.6, 2.5); };

  // ---------- set pieces first (fixed parts of campus; 5 each) ----------
  const lakeArea = (() => {
    const lp = place('Manzanita Lake');
    const waters = world.areas.filter((a) => a.kind === 'water' && a.ring?.length > 2);
    if (!lp) return null;
    return waters.find((a) => pointInRing(a.ring, lp.x, lp.z)) || waters.sort((a, b) => Math.hypot(a.ring[0][0] - lp.x, a.ring[0][1] - lp.z) - Math.hypot(b.ring[0][0] - lp.x, b.ring[0][1] - lp.z))[0];
  })();
  // a point on the lake's bank: a point of the shore line pushed 2.5-7 m away from the water
  function shorePoint() {
    if (!lakeArea) return null;
    const r = lakeArea.ring, i = Math.floor(rand() * r.length), [ax, az] = r[i], [bx, bz] = r[(i + 1) % r.length];
    const t = rand(), px = ax + (bx - ax) * t, pz = az + (bz - az) * t;
    const L = Math.hypot(bx - ax, bz - az) || 1, nx = -(bz - az) / L, nz = (bx - ax) / L, off = R(2.5, 7);
    for (const s of [1, -1]) { const x = px + nx * off * s, z = pz + nz * off * s; if (!C.inWater(x, z)) return { x, z }; }
    return null;
  }
  let minZc = Infinity, maxZc = -Infinity;
  for (const [, z] of ring) { minZc = Math.min(minZc, z); maxZc = Math.max(maxZc, z); }
  const northCut = minZc + (maxZc - minZc) * 0.22; // z is south: the north end has the smallest z
  const fieldsPlaces = ['Mackay Stadium', 'William Peccole Park'].map(place).filter(Boolean);
  const pitches = world.areas.filter((a) => (a.kind === 'pitch' || a.kind === 'track' || a.kind === 'stadium') && a.ring?.length > 2)
    .filter((a) => fieldsPlaces.some((p) => Math.hypot(a.ring[0][0] - p.x, a.ring[0][1] - p.z) < 260));
  const setGen = {
    quad: () => { const p = place('The Quad'); return p && near(p.x, p.z, 8, 110); },
    lake: () => (rand() < 0.7 ? shorePoint() : (() => { const p = place('Manzanita Lake'); return p && near(p.x, p.z, 30, 140); })()),
    hill: () => { const n = C.nodes[liveOnCampus[Math.floor(rand() * liveOnCampus.length)]]; return n.z < northCut ? near(n.x, n.z, 0.6, 4) : null; },
    arts: () => { const p = place(rand() < 0.5 ? 'Church Fine Arts' : 'Mathewson-IGT Knowledge Center'); return p && near(p.x, p.z, 15, 90); },
    fields: () => {
      if (pitches.length && rand() < 0.5) { const a = pitches[Math.floor(rand() * pitches.length)]; const [x, z] = a.ring[Math.floor(rand() * a.ring.length)]; return near(x, z, 1, 12); }
      const p = fieldsPlaces[Math.floor(rand() * fieldsPlaces.length)]; return p && near(p.x, p.z, 40, 130);
    },
  };
  for (const s of SETS) {
    const n = fill(`set:${s.id}`, 'set', COUNTS.setPieces, setGen[s.id], { tries: 20000, extra: (i) => ({ set: s.id, piece: i }) });
    if (n < COUNTS.setPieces) throw new Error(`hunt spots: only ${n} pieces for set ${s.id}`);
  }

  // ---------- rare ----------
  // feathers: the top rows of the stadium's sideline stands (the client's stepped grandstands)
  const stands = stadiumStands(world, C.heightAt);
  if (stands) {
    const ts = [-0.62, -0.05, 0.55];
    for (const st of stands) for (const t0 of ts) {
      const t = t0 + R(-0.08, 0.08);
      const [x, z] = st.at(t);
      const n = C.nearestNode(x, z, 120);
      add('feather', 'rare', { x, y: st.y, z, node: n }, { stand: st.side });
    }
  }
  const planet = place('Fleischmann Planetarium');
  fill('lens', 'rare', COUNTS.rare, () => planet && near(planet.x, planet.z, 14, 70), { tries: 20000 });
  // compass: the far edges of the campus, one per sector around the middle, picked among the farthest walkable points
  {
    let cx = 0, cz = 0; for (const [x, z] of ring) { cx += x; cz += z; } cx /= ring.length; cz /= ring.length;
    const sectors = Array.from({ length: COUNTS.rare }, () => []);
    for (const i of liveOnCampus) {
      const n = C.nodes[i];
      if (distToRing(ring, n.x, n.z) > 45) continue;
      const a = (Math.atan2(n.z - cz, n.x - cx) + Math.PI) / (Math.PI * 2);
      sectors[Math.min(COUNTS.rare - 1, Math.floor(a * COUNTS.rare))].push({ i, d: Math.hypot(n.x - cx, n.z - cz) });
    }
    for (const sec of sectors) {
      sec.sort((a, b) => b.d - a.d || a.i - b.i);
      const top = shuffle(sec.slice(0, 40));
      for (const { i } of top) { const n = C.nodes[i]; const c = near(n.x, n.z, 0.5, 2); if (!spaced(c.x, c.z, 'compass')) continue; const g = ground(c.x, c.z); if (g) { add('compass', 'rare', g); break; } }
    }
  }
  // postcards: one at every landmark, on the path next to it
  for (const p of C.places.filter((q) => q.landmark)) {
    const nd = C.nodes[p.node];
    const ok = fill('postcard', 'rare', 1, () => near(nd.x, nd.z, 0.5, 6), { tries: 400, extra: { landmark: p.name } });
    if (!ok) { const g = ground(nd.x, nd.z); if (g) add('postcard', 'rare', g, { landmark: p.name }); }
  }

  // ---------- common ----------
  const broad = trees.filter((t) => !t.conifer && onCampus(t.x, t.z));
  const conifers = trees.filter((t) => t.conifer && onCampus(t.x, t.z) && distToRing(ring, t.x, t.z) < 120);
  const lawns = world.areas.filter((a) => (a.kind === 'lawn' || a.kind === 'garden') && a.ring?.length > 2 && onCampus(a.ring[0][0], a.ring[0][1]));
  const inLawn = () => {
    const a = lawns[Math.floor(rand() * lawns.length)]; let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of a.ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const x = R(x0, x1), z = R(z0, z1); return pointInRing(a.ring, x, z) ? { x, z } : null;
  };
  const underTree = (list) => () => { if (!list.length) return null; const t = list[Math.floor(rand() * list.length)]; return near(t.x, t.z, Math.max(0.6, t.r * 0.4), Math.max(1.2, t.r * 0.9)); };
  fill('leaf', 'common', COUNTS.common, () => (rand() < 0.5 ? inLawn() : underTree(broad)()), { tries: 30000 });
  fill('pebble', 'common', COUNTS.common, shorePoint, { tries: 30000 });
  fill('cone', 'common', COUNTS.common, () => (rand() < 0.7 && conifers.length ? underTree(conifers)() : (() => { const c = nodeNear(); return distToRing(ring, c.x, c.z) < 70 ? c : null; })()), { tries: 30000 });
  // paper cranes: courtyards and doorways, i.e. walkable points within a few metres of a building wall
  const nearWall = () => {
    const c = nodeNear();
    for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; if (C.inBuilding(c.x + Math.cos(a) * 5, c.z + Math.sin(a) * 5)) return c; }
    return null;
  };
  fill('crane', 'common', COUNTS.common, nearWall, { tries: 30000 });

  // ids, nearest named place
  const seq = {};
  for (const s of spots) {
    const k = s.kind.replace('set:', 'set-');
    seq[k] = (seq[k] || 0) + 1;
    s.id = `${k}-${String(seq[k]).padStart(2, '0')}`;
    let best = null, bd = Infinity;
    for (const p of C.places) { const d = Math.hypot(p.x - s.x, p.z - s.z); if (d < bd) { bd = d; best = p; } }
    s.place = s.landmark || (s.kind === 'feather' ? 'Mackay Stadium' : best?.name || 'Campus');
    s.placeDist = s.landmark ? Math.hypot(place(s.landmark).x - s.x, place(s.landmark).z - s.z) : bd;
  }
  const counts = {};
  for (const s of spots) counts[s.kind] = (counts[s.kind] || 0) + 1;
  // the surface a player may stand on: the terrain, or a walkable stadium surface, step by step (server/hunt/index.js
  // "air" rule and server/hunt/vertical.js)
  const surface = stadiumSurface(world, C.heightAt);
  const groundAt = (x, z) => Math.max(C.heightAt(x, z), stadiumTopAt(surface, x, z));
  return { seed: String(seed), spots, byId: new Map(spots.map((s) => [s.id, s])), counts, groundAt };
}

export const KIND_TIER = Object.fromEntries(KINDS.map((k) => [k.id, k.tier]));
