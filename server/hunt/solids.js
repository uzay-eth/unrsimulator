// The client's landmark solids for spot placement (server/hunt/spots.js): a find is never placed inside or under one.
// The client builds them from src/landmarks (statues, steps, walls, the stadium's stands...); the release ships no src/
// and the server has no three.js, so their footprints and heights are generated into landmark-solids.json next to this
// file. Regenerate after a landmark changes: `node server/hunt/solids.js --write` (spots.test.js fails while the file
// is stale). A season's private seed draws any spot on campus, so without this one random seed in four put a find
// inside a landmark (found by the many-seeds placement test; the default seed happened to be clear).
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SOLIDS_FILE = path.join(HERE, 'landmark-solids.json');
const CELL = 16;
const r2 = (v) => Math.round(v * 100) / 100;

/** the landmark colliders as the client builds them -> {v: 1, solids: [{pts:[[x,z]...]} | {cyl:[x,z,r]}, y0, y1],
 * noCollider: [building ids]}. noCollider: the generic buildings a landmark replaces without keeping their collider
 * (src/engine/engine.js keepCol), which server/hunt/geometry.js leaves out of the solid world */
export async function buildLandmarkSolids(root = path.resolve(HERE, '../..')) {
  const { campus } = await import(pathToFileURL(path.join(root, 'server/ambient/sim/index.js')).href);
  const { LANDMARKS } = await import(pathToFileURL(path.join(root, 'src/landmarks/index.js')).href);
  const C = campus();
  const world = JSON.parse(readFileSync(path.join(root, 'public/data/world.json'), 'utf8'));
  const byId = new Map(world.buildings.map((b) => [b.id, b]));
  const solids = [];
  const box = (c) => {
    const ca = Math.cos(c.rot || 0), sa = Math.sin(c.rot || 0), hw = c.w / 2, hd = c.d / 2; // src/engine/collision.js polyFromBox
    return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([u, v]) => [r2(c.x + u * ca + v * sa), r2(c.z - u * sa + v * ca)]);
  };
  const ctx = {
    world, heightAt: C.heightAt, building: (id) => byId.get(id) || null, palette: {}, materials: {},
    findPlace: (t) => world.places.find((p) => p.name.toLowerCase().includes(String(t).toLowerCase())) || null,
    normalAt: () => ({ x: 0, y: 1, z: 0 }), quality: 'high', isMobile: false, config: {},
    addCollider: (c) => {
      const y = { y0: r2(c.y0), y1: r2(c.y1) };
      if (c.type === 'cyl') solids.push({ cyl: [r2(c.x), r2(c.z), r2(c.r)], ...y });
      else { const pts = c.type === 'box' ? box(c) : c.pts?.map(([x, z]) => [r2(x), r2(z)]); if (pts?.length >= 3) solids.push({ pts, ...y }); }
    },
  };
  const noCollider = new Set();
  for (const L of LANDMARKS) {
    L.build(ctx);
    if (L.keepCollider !== false) continue;
    for (const id of L.replaces || []) if (byId.has(id)) noCollider.add(id);
    if (L.find?.name) for (const b of world.buildings) if (b.name && b.name.toLowerCase() === L.find.name.toLowerCase()) noCollider.add(b.id);
  }
  return { v: 1, solids, noCollider: [...noCollider].sort() };
}

function inside(pts, x, z) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i], [xj, zj] = pts[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

/** a landmark-solids file that cannot be used; reason: 'solids_missing' | 'solids_malformed' | 'solids_empty' */
export class SolidsError extends Error {
  constructor(reason, file, detail) { super(`${path.basename(file)}: ${reason}${detail ? ` (${detail})` : ''}`); this.reason = reason; this.file = file; }
}
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const xz = (q) => Array.isArray(q) && q.length === 2 && num(q[0]) && num(q[1]);
/** why one entry is not a solid as buildLandmarkSolids writes it, or null */
function badSolid(s) {
  if (!s || typeof s !== 'object') return 'not an object';
  if (!num(s.y0) || !num(s.y1) || s.y1 < s.y0) return 'y0/y1';
  if (s.cyl !== undefined) return Array.isArray(s.cyl) && s.cyl.length === 3 && s.cyl.every(num) && s.cyl[2] > 0 && s.pts === undefined ? null : 'cyl';
  return Array.isArray(s.pts) && s.pts.length >= 3 && s.pts.every(xz) ? null : 'pts';
}

/**
 * -> {solidIn(x, z, ya, yb): a solid overlaps the vertical span at (x, z), count}. The placement depends on it (the same
 * seed must give the same table), so the file must be there and well formed, with at least one solid: otherwise this
 * throws a SolidsError and the hunt does not open (review Codex 5: a damaged file silently changed the placement).
 */
export function loadSolids(file = SOLIDS_FILE) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (e) { throw new SolidsError('solids_missing', file, e.code); }
  let doc;
  try { doc = JSON.parse(text); } catch { throw new SolidsError('solids_malformed', file, 'not JSON'); }
  if (!doc || typeof doc !== 'object' || doc.v !== 1 || !Array.isArray(doc.solids)) throw new SolidsError('solids_malformed', file, 'want {v: 1, solids: [...]}');
  const list = doc.solids;
  if (!list.length) throw new SolidsError('solids_empty', file);
  if (doc.noCollider !== undefined && !(Array.isArray(doc.noCollider) && doc.noCollider.every((v) => typeof v === 'string'))) throw new SolidsError('solids_malformed', file, 'noCollider');
  for (let i = 0; i < list.length; i++) { const why = badSolid(list[i]); if (why) throw new SolidsError('solids_malformed', file, `solid ${i}: ${why}`); }
  const grid = new Map();
  for (const s of list) {
    let bb;
    if (s.cyl) { const [x, z, r] = s.cyl; bb = [x - r, z - r, x + r, z + r]; } else {
      bb = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, z] of s.pts) { bb[0] = Math.min(bb[0], x); bb[1] = Math.min(bb[1], z); bb[2] = Math.max(bb[2], x); bb[3] = Math.max(bb[3], z); }
    }
    s.bb = bb;
    for (let i = Math.floor(bb[0] / CELL); i <= Math.floor(bb[2] / CELL); i++)
      for (let j = Math.floor(bb[1] / CELL); j <= Math.floor(bb[3] / CELL); j++) {
        const k = `${i},${j}`;
        (grid.get(k) || grid.set(k, []).get(k)).push(s);
      }
  }
  return {
    count: list.length,
    solids: list, noCollider: doc.noCollider || [],
    solidIn(x, z, ya, yb) {
      for (const s of grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) || []) {
        if (yb < s.y0 || ya > s.y1) continue;
        if (x < s.bb[0] || x > s.bb[2] || z < s.bb[1] || z > s.bb[3]) continue;
        if (s.cyl ? Math.hypot(x - s.cyl[0], z - s.cyl[1]) <= s.cyl[2] : inside(s.pts, x, z)) return true;
      }
      return false;
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv.includes('--write')) {
  const out = await buildLandmarkSolids();
  writeFileSync(SOLIDS_FILE, JSON.stringify(out) + '\n');
  console.log(`${SOLIDS_FILE}: ${out.solids.length} solids`);
}
