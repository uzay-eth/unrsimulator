// Compare the Real road builder's rendered triangles of two checkouts, per 16 m tile, mesh and quality tier.
// Usage: node tools/map-audit/road-tiles.mjs <base-checkout> <head-checkout> [--tiers high,medium,low]
// A triangle is keyed by its three vertices rounded to a millimetre (order-free); a tile is listed when the
// multisets of keys whose centroid falls in it differ. Each checkout needs src/ and public/data/.
import path from 'node:path';
import { buildRoads, nearestPlace } from './steep-paving.mjs';

const args = process.argv.slice(2);
const [base, head] = args.filter((a) => !a.startsWith('--')).map((a) => path.resolve(a));
if (!base || !head) throw new Error('Usage: road-tiles.mjs <base-checkout> <head-checkout> [--tiers high,medium,low]');
const tierArg = args.indexOf('--tiers');
const tiers = (tierArg < 0 ? 'high,medium,low' : args[tierArg + 1]).split(',');

function collect(scene) {
  const tiles = new Map();
  scene.traverse((mesh) => {
    if (!mesh.geometry) return;
    const p = mesh.geometry.attributes.position.array;
    const ix = mesh.geometry.index?.array;
    const count = ix ? ix.length : p.length / 3;
    for (let i = 0; i < count; i += 3) {
      const v = [0, 1, 2].map((k) => 3 * (ix ? ix[i + k] : i + k));
      const key = v
        .map((a) => [p[a], p[a + 1], p[a + 2]].map((n) => Math.round(n * 1000)).join(','))
        .sort()
        .join(';');
      const cx = (p[v[0]] + p[v[1]] + p[v[2]]) / 3,
        cz = (p[v[0] + 2] + p[v[1] + 2] + p[v[2] + 2]) / 3;
      const tile = Math.floor(cx / 16) + ',' + Math.floor(cz / 16);
      let t = tiles.get(tile);
      if (!t) tiles.set(tile, (t = new Map()));
      const k = mesh.name + '|' + key;
      t.set(k, (t.get(k) || 0) + 1);
    }
  });
  return tiles;
}

for (const quality of tiers) {
  const a = await buildRoads(base, quality);
  const b = await buildRoads(head, quality);
  const ta = collect(a.scene),
    tb = collect(b.scene);
  const changed = [];
  for (const tile of new Set([...ta.keys(), ...tb.keys()])) {
    const ma = ta.get(tile) || new Map(),
      mb = tb.get(tile) || new Map();
    const perMesh = {};
    for (const k of new Set([...ma.keys(), ...mb.keys()])) {
      const d = (mb.get(k) || 0) - (ma.get(k) || 0);
      if (!d) continue;
      const mesh = k.slice(0, k.indexOf('|'));
      perMesh[mesh] ??= { removed: 0, added: 0 };
      perMesh[mesh][d < 0 ? 'removed' : 'added'] += Math.abs(d);
    }
    if (Object.keys(perMesh).length) {
      const [i, j] = tile.split(',').map(Number);
      changed.push({ tile, near: nearestPlace(b.world, i * 16 + 8, j * 16 + 8), perMesh });
    }
  }
  changed.sort((x, y) => x.tile.localeCompare(y.tile, 'en', { numeric: true }));
  console.log(`${quality}: ${changed.length} changed tiles`);
  for (const c of changed)
    console.log(
      `  tile ${c.tile.padEnd(8)} near ${c.near}: ` +
        Object.entries(c.perMesh)
          .map(([m, d]) => `${m} -${d.removed} +${d.added}`)
          .join(', '),
    );
}
