// Where can a snow drift go near a place? Lists points near each given place that pass the same rules as the drift
// test in server/snow/snow.test.js ("all campus snow piles ... are clear of"): outside every building and at least
// 4.5 m from one, water >= 14 m, vehicular roads >= 15 m, hunt spots >= 10 m, clear of every tree's soil circle and
// every planting well by 0.5 m; plus not on a footpath and on walkable ground. Run from the repository root:
//   node tools/fix/pile-spots.mjs "Peavine Hall" "Sierra Hall" "Nevada Living Learning Community"
import fs from 'node:fs';
import { campus } from '../../server/ambient/sim/index.js';
import { SNOW_PILES } from '../../server/snow/protocol.js';
import { buildSpots } from '../../server/hunt/spots.js';
import { pointInRing, edgeDistance, areaDistance } from '../../src/year/chapter/geometry.js';
import { renderableTrees } from '../../src/world/placement.js';

const world = JSON.parse(fs.readFileSync('public/data/world.json', 'utf8'));
const C = campus();
const raw = fs.readFileSync('public/data/trees.bin');
const placed = renderableTrees(world, raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
const dv = new DataView(placed);
const trees = [];
for (let o = 0; o < placed.byteLength; o += world.meta.trees.stride) {
  const rad = Math.max(2.2, Math.min(10.5, (dv.getUint8(o + 5) / 10) * 1.18));
  trees.push({ x: dv.getInt16(o, true) / 10, z: dv.getInt16(o + 2, true) / 10, soilR: 0.46 * rad });
}
const wells = world.treeWells || [];
const hunt = buildSpots(world).spots || buildSpots(world);
const water = world.areas.filter((a) => a.kind === 'water');
const FOOT = ['footway', 'path', 'pedestrian', 'cycleway', 'steps'];
const seg = (px, pz, ax, az, bx, bz) => { const dx = bx - ax, dz = bz - az; const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(px - (ax + t * dx), pz - (az + t * dz)); };

export function clearances(x, z, radius = 1.45) {
  let building = Infinity, inside = false;
  for (const b of world.buildings) {
    if (Math.abs(b.fp[0][0] - x) > 200 || Math.abs(b.fp[0][1] - z) > 200) continue;
    if (pointInRing(b.fp, x, z)) inside = true;
    building = Math.min(building, edgeDistance(b.fp, x, z));
  }
  let wat = Infinity;
  for (const a of water) wat = Math.min(wat, areaDistance(a, x, z));
  let road = Infinity, path = Infinity;
  for (const r of world.roads) {
    let d = Infinity;
    for (let i = 0; i < r.pts.length - 1; i++) d = Math.min(d, seg(x, z, r.pts[i][0], r.pts[i][1], r.pts[i + 1][0], r.pts[i + 1][1]));
    if (FOOT.includes(r.kind)) path = Math.min(path, d - (r.w || 3) * 0.5); else road = Math.min(road, d - (r.w || 6) * 0.5);
  }
  let find = Infinity;
  for (const s of hunt) find = Math.min(find, Math.hypot(x - s.x, z - s.z));
  let tree = Infinity;
  for (const t of trees) tree = Math.min(tree, Math.hypot(x - t.x, z - t.z) - (t.soilR + radius));
  let well = Infinity;
  for (const w of wells) well = Math.min(well, Math.hypot(x - w.x, z - w.z) - (w.radius + radius));
  const r1 = (v) => (Number.isFinite(v) ? +v.toFixed(1) : null);
  return { building: r1(building), inside, water: r1(wat), road: r1(road), path: r1(path), find: r1(find), tree: r1(tree), well: r1(well), blocked: C.blocked(x, z), y: r1(C.heightAt(x, z)) };
}
const big = (v) => v === null || v === undefined ? Infinity : v;
// the test's limits with a margin on each
export const passes = (c) => !c.inside && !c.blocked && big(c.building) >= 5.5 && big(c.water) >= 15 && big(c.road) >= 17 && big(c.path) >= 2 && big(c.find) >= 11 && big(c.tree) >= 1 && big(c.well) >= 1;

if (process.argv[1] && process.argv[1].endsWith('pile-spots.mjs')) {
  console.log(`${trees.length} trees, ${wells.length} planting wells, ${hunt.length} hunt spots, ${water.length} water areas`);
  console.log('existing drifts that do not pass with the margins (the test itself is looser):');
  for (const p of SNOW_PILES) { const c = clearances(p.x, p.z, p.radius); if (!passes(c)) console.log('  ', p.id.padEnd(22), JSON.stringify(c)); }
  for (const name of process.argv.slice(2)) {
    const place = world.places.find((p) => p.name === name);
    if (!place) { console.log(name, ': no such place'); continue; }
    const cands = [];
    for (let r = 8; r <= 70; r += 2) for (let k = 0; k < 64; k++) {
      const x = Math.round((place.x + Math.cos(k / 64 * Math.PI * 2) * r) * 2) / 2, z = Math.round((place.z + Math.sin(k / 64 * Math.PI * 2) * r) * 2) / 2;
      const c = clearances(x, z);
      if (passes(c)) cands.push({ x, z, d: +Math.hypot(x - place.x, z - place.z).toFixed(0), ...c });
    }
    cands.sort((a, b) => a.d - b.d || b.tree - a.tree);
    console.log(`${name} (${place.x.toFixed(0)}, ${place.z.toFixed(0)}): ${cands.length} candidates; nearest:`);
    for (const c of cands.slice(0, 5)) console.log('  ', JSON.stringify(c));
  }
}
