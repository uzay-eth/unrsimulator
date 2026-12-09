// The Quad market's switch: on only in a build made with it, and off for one page with ?hub=0.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HUB_BUILD_ON, hubOn } from './switch.js';

const q = (s) => new URLSearchParams(s);

test('a build made without the switch never has the square, whatever the page asks', () => {
  assert.equal(HUB_BUILD_ON, false, 'node has no build environment: the switch reads as off');
  for (const s of ['', 'hub=1', 'hub=ring', 'hub=on']) assert.equal(hubOn(q(s)), false, s);
  assert.equal(hubOn(q('hub=1'), false), false);
});

test('a build made with the switch has the square unless the page turns it off', () => {
  for (const s of ['', 'play', 'hub=1', 'hub=on', 'hub=ring', 'hub=', 'hub=2']) assert.equal(hubOn(q(s), true), true, s);
  for (const s of ['hub=0', 'hub=off', 'hub=false', 'hub=OFF', 'hub=%200%20']) assert.equal(hubOn(q(s), true), false, s);
});

test('a missing or odd params object counts as no page parameter', () => {
  assert.equal(hubOn(null, true), true);
  assert.equal(hubOn({}, true), true);
  assert.equal(hubOn(undefined, false), false);
});
