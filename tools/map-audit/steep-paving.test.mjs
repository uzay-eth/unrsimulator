// node --test tools/map-audit/steep-paving.test.mjs
// Issue #141: the parking lot by Legacy Hall stops at the foot of its bank. No asphalt face steeper than
// 50 degrees (at least 0.05 m^2 and 0.15 m across) within 25 m of the site, in the high and low Real builds.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { steepPaving } from './steep-paving.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('no asphalt stands on edge beside Legacy Hall', async () => {
  for (const quality of ['high', 'low']) {
    const { totals, list } = await steepPaving(root, { quality, box: [-152, -102, -241, -191] });
    const asphalt = list.filter((t) => t.kind === 'asphalt');
    assert.equal(totals.asphalt, 0, `${quality}: ${JSON.stringify(asphalt.slice(0, 3))}`);
  }
});
