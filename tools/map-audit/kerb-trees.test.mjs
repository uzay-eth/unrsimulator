// node --test tools/map-audit/kerb-trees.test.mjs
// Issue #147: every rendered survey trunk, not only wells and moved stems,
// clears the rendered kerbs, walks, roads and bridges in all five builds, and
// the shipped clearance record matches a fresh replay (all but the count of protected triangles).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../..', import.meta.url));

test('no rendered trunk meets a kerb in any look', () => {
  const out = execFileSync(process.execPath, ['tools/map-audit/trunk-clearance.mjs', '.'], {
    cwd: root, encoding: 'utf8', maxBuffer: 64 << 20,
  });
  const looks = out.trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(looks.map((r) => r.look), ['classic', 'realm', 'real-low', 'real-medium', 'real-high']);
  for (const r of looks) {
    assert.equal(r.auditedStems + r.unalteredStemsWithoutWells, r.renderedStems, r.look);
    assert.equal(r.stationary.root.overlaps, 0, r.look + ' stationary root overlaps');
    assert.equal(r.stationary.rootAndLean.overlaps, 0, r.look + ' stationary trunk overlaps');
    assert.equal(r.rootAndLean.overlaps + r.soil.overlaps + r.movedMargin.offenderCount, 0, r.look + ' planting gate');
    assert.deepEqual(r.offending, [], r.look);
  }
  // The record also carries each look's count of protected triangles (kerbs, walks, roads, bridges). Any other map
  // change moves that count (a bridge rail, a dropped lot tile), so it is left out; everything else must be the record.
  const shipped = readFileSync(new URL('../../docs/mmo/map/trunk-clearance.jsonl', import.meta.url), 'utf8');
  const withoutTriangles = (text) => text.trim().split('\n').map((line) => ({ ...JSON.parse(line), triangles: undefined }));
  assert.deepEqual(withoutTriangles(out), withoutTriangles(shipped));
});
