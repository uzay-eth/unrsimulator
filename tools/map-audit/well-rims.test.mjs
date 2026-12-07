// node --test tools/map-audit/well-rims.test.mjs
// Issue #145: in every look and Real tier, no soil-well edging sample (16 points
// on 0.86 of the radius) floats or sinks more than 15 cm against its support.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { LIMIT, wellRims } from './well-rims.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

test('tree-well rims sit on their paving in every look', async () => {
  const results = await wellRims(root);
  assert.deepEqual(results.map((r) => r.look), ['classic', 'realm', 'real-low', 'real-medium', 'real-high']);
  for (const r of results) {
    assert(r.wells > 3000, r.look + ': too few wells');
    assert.equal(r.above, 0, `${r.look} rim floats more than ${LIMIT} m: ${JSON.stringify(r.worstAbove[0])}`);
    assert.equal(r.below, 0, `${r.look} rim sinks more than ${LIMIT} m: ${JSON.stringify(r.worstBelow[0])}`);
  }
});
