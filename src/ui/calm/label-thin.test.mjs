// node --test src/ui/calm/label-thin.test.mjs : the 3D place names with the calm HUD on (issue #105, point 1)
import test from 'node:test';
import assert from 'node:assert/strict';
import { HUD_SEL, labelLimits, nameKey } from '../../world/labels.js';

test('without the calm HUD the limits are the ones of main', () => {
  assert.deepEqual(labelLimits({ calm: false, small: false, quality: 'high' }), { maxD: [360, 220, 130, 70], fadeW: [80, 70, 45, 25], maxN: 10 });
  assert.equal(labelLimits({ calm: false, small: false, quality: 'medium' }).maxN, 8);
  assert.deepEqual(labelLimits({ calm: false, small: true }), { maxD: [300, 140, 70, 0], fadeW: [80, 70, 45, 25], maxN: 5 });
  assert.deepEqual(labelLimits(), labelLimits({ calm: false, small: false, quality: 'high' }));
});

test('calm HUD: landmarks reach as far as before; the lesser tiers reach less far and fewer names show at once', () => {
  for (const small of [false, true]) {
    const a = labelLimits({ calm: false, small }), b = labelLimits({ calm: true, small });
    assert.equal(b.maxD[0], a.maxD[0], 'landmarks unchanged');
    for (const tier of [1, 2, 3]) assert.ok(b.maxD[tier] <= a.maxD[tier], `tier ${tier} not farther`);
    assert.ok(b.maxD[1] < a.maxD[1] && b.maxD[2] < a.maxD[2], 'campus buildings and other places nearer only');
    assert.ok(b.maxN < a.maxN, 'fewer at once');
    for (const tier of [0, 1, 2, 3]) assert.ok(b.maxD[tier] === 0 || b.fadeW[tier] < b.maxD[tier], 'a label is at full strength somewhere in its range');
  }
  // a campus building 180 m away ("Distinguished Nevad…" across the Quad): labelled on main, not with the calm HUD
  assert.ok(180 < labelLimits({ calm: false }).maxD[1] && 180 > labelLimits({ calm: true }).maxD[1]);
});

test('the name under the round map is matched to its label whatever the case or a bracketed note', () => {
  assert.equal(nameKey('The Quad'), 'the quad');
  assert.equal(nameKey('Mathewson-IGT Knowledge Center (MIKC)'), 'mathewson-igt knowledge center');
  assert.equal(nameKey('  Morrill Hall '), 'morrill hall');
  assert.equal(nameKey(''), '');
  assert.equal(nameKey(null), '');
});

test('HUD_SEL reserves loading status and active guide/MMO/calm/snow/year/onboard HUD cards (#307)', () => {
  const sels = new Set(HUD_SEL.split(',').map((s) => s.trim()));
  for (const required of [
    '.real-loading-status',
    '.calm-clock', '.calm-menu-btn', '.calm-place', '.calm-fact', '.hud-tools', '.help-hint',
    '.mmo-bottom', '.mmo-scrolls', '.mmo-tracker', '.mmo-qnote', '.mmo-qdone', '.mmo-pin-card', '.mmo-duel', '.mmo-invite', '.mmo-land',
    '.snow-carry-row', '.snow-throw-btn', '.snow-scoop-btn', '.snow-pile-hint', '.snow-tally-pill',
    '.yr-month', '.yr-chip', '.yr-chip-hint', '.yr-list', '.yr-title-card',
    '.onb-tut',
  ]) {
    assert.ok(sels.has(required), `HUD_SEL should include ${required}`);
  }
});
