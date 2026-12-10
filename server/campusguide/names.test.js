// The Campus Guide's name is reserved: a player cannot pose as the guide in public chat (server/core/names.js and the
// onboarding check in src/onboard/store.js both read shared/names.js). "Sage" stays an ordinary name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateCustomName } from '../core/names.js';
import { validateClientName } from '../../src/onboard/store.js';

test('"Campus Guide" and its spellings are reserved on the server', () => {
  for (const bad of ['Campus Guide', 'campus  guide', 'CampusGuide', 'campusguide', 'Campus_Guide', 'Campus-Guide',
    'CAMPUS GUIDE', 'The Campus Guide', 'CampusGuide99', 'Campus Guide 2', 'Real CampusGuide', 'Campus GuIde', 'C4mpus Guide']) {
    const r = validateCustomName(bad);
    assert.equal(r.ok, false, `should be refused: ${bad}`);
    assert.equal(r.code, 'reserved', `${bad} -> ${r.code}`);
  }
  assert.equal(validateCustomName('Campus.Guide').ok, false); // refused for its characters already
});

test('"Sage" and ordinary names stay accepted', () => {
  for (const ok of ['Sage', 'Sage Miller', 'Campus Lover', 'Guide Dog Fan', 'Maria Lopez']) {
    const r = validateCustomName(ok);
    assert.equal(r.ok, true, `${ok} -> ${r.code}`);
  }
});

test('the onboarding check refuses "Campus Guide" too and keeps "Sage"', () => {
  assert.equal(validateClientName('Campus Guide').ok, false);
  assert.equal(validateClientName('CampusGuide').ok, false);
  assert.equal(validateClientName('Sage').ok, true);
});
