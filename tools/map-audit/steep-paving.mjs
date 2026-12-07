// Count paved triangles of the Real road builder that stand steeper than any walkable or drivable surface.
// Usage: node tools/map-audit/steep-paving.mjs <checkout> [--deg 50] [--area 0.05] [--height 0.15]
//        [--tiers high,medium,low] [--box x0,x1,z0,z1] [--list] [--json out.json]
// A face is measured by its true 3D normal. 50 degrees from horizontal is a 119 % grade, several times any
// street, ramp or lot; kerbs, stair risers and curb faces are built in other meshes and are not counted.
// Faces under 0.05 m^2, or under 0.15 m across (twice the area over the longest edge), are slivers along an
// outline or a drape fold; they read as a line at most, not as paving standing on edge.
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

export const PAVING = { 'real-roads-asphalt': 'asphalt', 'real-sidewalks': 'sidewalk', 'real-brick-plazas': 'brick' };

export async function buildRoads(checkout, quality) {
  const root = path.resolve(checkout);
  const read = (file) => fs.readFileSync(path.join(root, 'public/data', file));
  const world = JSON.parse(read('world.json'));
  const { Grid, makeHeightAt } = await import(path.join(root, 'src/world/data.js'));
  const grid = (name) => new Grid(world.meta[name], Uint8Array.from(read(name + '.bin')).buffer);
  if (world.treeSites) {
    const { renderableTrees } = await import(path.join(root, 'src/world/placement.js'));
    renderableTrees(world, Uint8Array.from(read(world.meta.trees.file)).buffer);
  }
  const heightAt = makeHeightAt(grid('terrain'), grid('far'));
  const { createRealRoads } = await import(path.join(root, 'src/real/ground/roads.js'));
  const scene = new THREE.Scene();
  const material = new THREE.MeshStandardMaterial();
  material.userData.realMaterial = true;
  createRealRoads({ world, heightAt, quality, scene, real: { materials: { get: () => material } } });
  return { world, heightAt, scene };
}

// Yield every indexed triangle of the named meshes with its slope (degrees from horizontal) and area.
export function* triangles(scene, names = Object.keys(PAVING)) {
  const meshes = [];
  scene.traverse((m) => m.geometry && names.includes(m.name) && meshes.push(m));
  for (const mesh of meshes) {
    const p = mesh.geometry.attributes.position.array;
    const ix = mesh.geometry.index?.array;
    const count = ix ? ix.length : p.length / 3;
    for (let i = 0; i < count; i += 3) {
      const a = 3 * (ix ? ix[i] : i),
        b = 3 * (ix ? ix[i + 1] : i + 1),
        c = 3 * (ix ? ix[i + 2] : i + 2);
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz);
      const area = len / 2;
      const longest = Math.sqrt(Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz,
        (vx - ux) ** 2 + (vy - uy) ** 2 + (vz - uz) ** 2));
      const slope = len ? (Math.acos(Math.min(1, Math.abs(ny) / len)) * 180) / Math.PI : 90;
      yield {
        mesh: mesh.name,
        area,
        across: longest ? len / longest : 0,
        slope,
        x: (p[a] + p[b] + p[c]) / 3,
        y: (p[a + 1] + p[b + 1] + p[c + 1]) / 3,
        z: (p[a + 2] + p[b + 2] + p[c + 2]) / 3,
        v: [p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[c], p[c + 1], p[c + 2]],
      };
    }
  }
}

export function nearestPlace(world, x, z) {
  let best = Infinity, name = null;
  for (const p of world.places) {
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d < best) { best = d; name = p.name; }
  }
  return name;
}

export async function steepPaving(root, { quality, deg = 50, area = 0.05, height = 0.15, box = null } = {}) {
  const { world, scene } = await buildRoads(root, quality);
  const { inside } = await import(path.join(path.resolve(root), 'src/world/roads.js'));
  const tiles = new Map(), list = [];
  const totals = { asphalt: 0, sidewalk: 0, brick: 0 }, campus = { asphalt: 0, sidewalk: 0, brick: 0 };
  for (const t of triangles(scene)) {
    if (t.slope <= deg || t.area < area || t.across < height) continue;
    if (box && (t.x < box[0] || t.x > box[1] || t.z < box[2] || t.z > box[3])) continue;
    const kind = PAVING[t.mesh];
    totals[kind]++;
    if (inside(world.meta.campus, t.x, t.z)) campus[kind]++;
    const key = Math.floor(t.x / 16) + ',' + Math.floor(t.z / 16);
    let row = tiles.get(key);
    if (!row) tiles.set(key, (row = { tile: key, asphalt: 0, sidewalk: 0, brick: 0, area: 0, maxSlope: 0 }));
    row[kind]++;
    row.area += t.area;
    row.maxSlope = Math.max(row.maxSlope, t.slope);
    list.push({ kind, slope: +t.slope.toFixed(1), area: +t.area.toFixed(3), across: +t.across.toFixed(2), v: t.v.map((n) => +n.toFixed(2)) });
  }
  const rows = [...tiles.values()]
    .map((r) => {
      const [i, j] = r.tile.split(',').map(Number);
      return { ...r, area: +r.area.toFixed(2), maxSlope: +r.maxSlope.toFixed(1), near: nearestPlace(world, i * 16 + 8, j * 16 + 8) };
    })
    .sort((a, b) => b.area - a.area || a.tile.localeCompare(b.tile));
  return { quality, deg, minArea: area, minAcross: height, totals, campus, tiles: rows, list };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => {
    const i = args.indexOf('--' + name);
    return i < 0 ? fallback : args[i + 1];
  };
  const root = path.resolve(args[0] && !args[0].startsWith('--') ? args[0] : '.');
  const deg = Number(opt('deg', 50)), area = Number(opt('area', 0.05)), height = Number(opt('height', 0.15));
  const box = opt('box', null)?.split(',').map(Number) ?? null;
  const out = [];
  for (const quality of opt('tiers', 'high,medium,low').split(',')) {
    const r = await steepPaving(root, { quality, deg, area, height, box });
    out.push(r);
    console.log(`${quality}: ${JSON.stringify(r.totals)} in ${r.tiles.length} tiles, inside the campus outline ${JSON.stringify(r.campus)} (> ${deg} deg, >= ${area} m^2, >= ${height} m across)`);
    for (const t of r.tiles)
      console.log(`  tile ${t.tile.padEnd(8)} asphalt ${t.asphalt} sidewalk ${t.sidewalk} brick ${t.brick} area ${t.area} m^2 max ${t.maxSlope} deg  near ${t.near}`);
    if (args.includes('--list')) for (const t of r.list) console.log('   ', JSON.stringify(t));
  }
  const json = opt('json', null);
  if (json) fs.writeFileSync(json, JSON.stringify(out.map(({ list, ...r }) => r), null, 1) + '\n');
}
