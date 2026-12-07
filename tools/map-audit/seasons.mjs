// Replay public test seasons. No spot coordinates or private season keys are written.
import assert from 'node:assert/strict';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { seasonSeeds as seeds } from './season-seeds.mjs';
import { loadMap } from './scene.mjs';
import { SurfaceIndex, intersectsPickup } from './surfaces.mjs';

const [baseDir, candidateDir] = process.argv.slice(2);
if (!candidateDir) throw new Error('Expected baseline and candidate checkouts with server and shared code');
const base = await import(path.resolve(baseDir, 'server/hunt/spots.js'));
const candidate = await import(path.resolve(candidateDir, 'server/hunt/spots.js'));
const { scene, world } = await loadMap(path.resolve(candidateDir));
const decks = new SurfaceIndex([scene.getObjectByName('bridge-superstructures')]);
const hash = (spots) =>
  createHash('sha256')
    .update(JSON.stringify(spots.map(({ id, x, y, z }) => [id, x, y, z])))
    .digest('hex');
let spots = 0,
  changed = 0,
  intersections = 0,
  wellTrunkIntersections = 0;
for (const seed of seeds) {
  const before = base.buildSpots({ seed }).spots;
  const after = candidate.buildSpots({ seed }).spots;
  if (hash(before) !== hash(after)) changed++;
  intersections += after.filter((p) => intersectsPickup(decks, p)).length;
  // A pickup centre must stay outside each planted trunk's footprint through
  // the hover interval. This horizontal test also catches centres above it.
  for (const spot of after) {
    if (world.treeWells?.some((w) => (spot.x - w.x) ** 2 + (spot.z - w.z) ** 2 <= w.trunkRadius ** 2))
      wellTrunkIntersections++;
  }
  spots += after.length;
}
console.log(JSON.stringify({ seeds: seeds.length, spots, changed, intersections, wellTrunkIntersections }));
assert.equal(changed, 0, 'A seeded hunt position changed');
assert.equal(intersections, 0, 'A bridge intersects a collectible hover volume');
assert.equal(wellTrunkIntersections, 0, 'A well trunk encloses a collectible hover centre');
