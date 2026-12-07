// node pipeline/build-tree-sites.mjs public/data /tmp/sites.json
// node tools/map-audit/tree-retention.mjs /tmp/sites.json docs/mmo/map/tree-retention.json
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { inside } from '../../src/world/roads.js';
import { placementSurface, renderableTrees } from '../../src/world/placement.js';

const [input, output] = process.argv.slice(2);
const records = JSON.parse(fs.readFileSync(input));
const dir = new URL('../../public/data/', import.meta.url);
const world = JSON.parse(fs.readFileSync(new URL('world.json', dir)));
const raw = fs.readFileSync(new URL(world.meta.trees.file, dir));
const stride = world.meta.trees.stride;
const surface = placementSurface(world);
const displayed = Buffer.from(renderableTrees(world, Uint8Array.from(raw).buffer));
const expected = new Map(),
  actual = new Map();
const add = (map, id) => map.set(id, (map.get(id) ?? 0) + 1);
assert.equal(records.length, raw.length / stride);
for (const [i, r] of records.entries()) {
  assert.equal(r.i, i);
  const b = Buffer.from(raw.subarray(i * stride, (i + 1) * stride));
  assert.equal(b.readInt16LE(0) / 10, r.x);
  assert.equal(b.readInt16LE(2) / 10, r.z);
  assert.equal(surface(r.x, r.z)?.kind ?? 'clear', r.source);
  if (r.reason) continue;
  assert.ok(Math.hypot(r.dx, r.dz) <= 40);
  b.writeInt16LE(b.readInt16LE(0) + r.dx, 0);
  b.writeInt16LE(b.readInt16LE(2) + r.dz, 2);
  add(expected, b.toString('hex'));
}
for (let o = 0; o < displayed.length; o += stride) add(actual, displayed.toString('hex', o, o + stride));
assert.deepEqual(actual, expected, 'coordinates and survey attributes match the production render buffer');

function counts(rows) {
  return {
    survey: rows.length,
    held: rows.filter((r) => r.source === 'clear').length,
    retained: rows.filter((r) => !r.reason).length,
    moved: rows.filter((r) => r.dx || r.dz).length,
    wells: rows.filter((r) => r.well).length,
    dropped: rows.filter((r) => r.reason).length,
  };
}
const campus = (x, z) => inside(world.meta.campus, x, z);
function region(test) {
  const rows = records.filter((r) => test(r.x, r.z));
  const endsInside = (r) => test((r.x * 10 + r.dx) / 10, (r.z * 10 + r.dz) / 10);
  const entering = records.filter((r) => !r.reason && !test(r.x, r.z) && endsInside(r)).length;
  const leaving = rows.filter((r) => !r.reason && !endsInside(r)).length;
  const atFinalPosition = records.filter((r) => !r.reason && endsInside(r)).length;
  return { ...counts(rows), entering, leaving, atFinalPosition };
}
function bySurface(rows) {
  return Object.fromEntries(
    [...new Set(rows.map((r) => r.source))]
      .sort()
      .map((kind) => [kind, counts(rows.filter((r) => r.source === kind))]),
  );
}
const places = {};
for (const name of ['The Quad', 'Lawlor Events Center', 'Fitzgerald Student Services', 'Great Basin Hall']) {
  const { x, z } = world.places.find((p) => p.name === name);
  const within = (tx, tz) => Math.hypot(x - tx, z - tz) <= 90;
  places[name] = { x, z, ...region(within), bySource: bySurface(records.filter((r) => within(r.x, r.z))) };
}
const cohorts = records.filter((r) => campus(r.x, r.z));
const distances = records
  .filter((r) => r.dx || r.dz)
  .map((r) => Math.hypot(r.dx, r.dz) / 10)
  .sort((a, b) => a - b);
const treeWells = new Set(world.treeWells.map((w) => [w.x, w.z].join(',')));
assert.equal(treeWells.size, records.filter((r) => r.well).length);
for (const r of records.filter((r) => r.well))
  assert.ok(treeWells.has([(r.x * 10 + r.dx) / 10, (r.z * 10 + r.dz) / 10].join(',')));
const labels = records
  .filter((r) => r.reason)
  .map(({ i, x, z, source, reason }) => ({ record: i, x, z, source, campus: campus(x, z), reason }));
const report = {
  rawSha256: createHash('sha256').update(raw).digest('hex'),
  whole: region(() => true),
  campus: region(campus),
  places,
  campusBySource: bySurface(cohorts),
  wholeBySource: bySurface(records),
  originalPlazas: Object.fromEntries(
    ['r5295042', 'r5295044'].map((id) => [id, counts(records.filter((r) => r.surface === id))]),
  ),
  shiftsMetres: {
    min: distances[0],
    median: +distances[Math.floor(distances.length / 2)].toFixed(3),
    max: distances.at(-1),
  },
  drops: labels,
};
assert.ok(report.campus.dropped <= 80);
fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
console.log(
  JSON.stringify({
    whole: report.whole,
    campus: report.campus,
    places,
    originalPlazas: report.originalPlazas,
    shiftsMetres: report.shiftsMetres,
  }),
);
