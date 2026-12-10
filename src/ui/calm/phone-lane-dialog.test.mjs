// Second round of the phone HUD lane (docs/designs/phone-hud.md, 4): an open conversation box ends the top lane at its
// top edge; the small pops that cannot be shown again are placed before the toast, which can; the Snow Golem panel
// clears the Visitor chip.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { planTopLane, below } from './phone/top-lane.js';

const fixed = [
  { left: 12, top: 12, right: 124, bottom: 56 }, // clock
  { left: 12, top: 62, right: 182, bottom: 108 }, // level bar
  { left: 266, top: 12, right: 378, bottom: 124 }, // round map
];

test('a conversation box open at 199 px: a toast has no room above it and waits', () => {
  const plan = planTopLane({ vw: 390, vh: 844, fixed, transients: [{ id: 'toast', left: 97.5, right: 292.5, h: 79 }], limit: Math.min(422, 199 - 8) });
  assert.deepEqual(plan.wait, ['toast']);
  assert.equal(plan.tops.toast, undefined);
});

test('the "+30 XP" pop is placed under the banner and the toast waits, not the other way round', () => {
  const src = fs.readFileSync(new URL('./phone/overlaps.js', import.meta.url), 'utf8');
  const order = [...src.matchAll(/\{ id: '(\w+)', sel:/g)].map((m) => m[1]);
  assert.ok(order.indexOf('xppop') < order.indexOf('toast'), order.join());
  assert.equal(order.at(-1), 'toast');
  // the measured boxes of the 390x844 run: Juno's bar, the banner, the pop, the toast
  const visitor = [...fixed, { left: 12, top: 116, right: 193.5, bottom: 160 }, { left: 266, top: 132, right: 378, bottom: 159 }]; // + the Visitor chip, the place name
  const plan = planTopLane({ vw: 390, vh: 844, fixed: visitor, busker: { left: 44.6, right: 345.4, h: 54 }, transients: [
    { id: 'banner', left: 120, right: 270, h: 65 }, { id: 'xppop', left: 119, right: 271, h: 30 }, { id: 'toast', left: 97.5, right: 292.5, h: 98.4 },
  ] });
  assert.ok(plan.tops.banner > plan.buskerTop + 54);
  assert.ok(plan.tops.xppop >= plan.tops.banner + 65 + 8);
  assert.deepEqual(plan.wait, ['toast']);
});

test('the Snow Golem panel goes one gap under the Visitor chip it sat on, and stays where nothing is in its way', () => {
  const chip = { left: 12, top: 116, right: 193.5, bottom: 160 };
  assert.equal(below(12, 248, [chip], 114, 8, 68.7), 168);
  assert.equal(below(12, 248, [], 114, 8, 68.7), 114);
  assert.equal(below(12, 248, [{ left: 266, top: 12, right: 378, bottom: 124 }], 114, 8, 68.7), 114); // the map is beside it
});
