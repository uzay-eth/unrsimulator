// A phone's picture sharpness (src/engine/phone-res.js): starts at the sharpest step, comes down one step at a time on
// a phone that keeps missing its frames, never up, never below the step every phone had before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPhoneRes, PHONE_RATIOS, PHONE_GRACE_S, PHONE_SLOW_FOR_S, PHONE_SETTLE_S, PHONE_SLOW_MS } from '../../src/engine/phone-res.js';

const run = (res, dt, seconds) => { const steps = []; for (let t = 0; t < seconds; t += dt) { const r = res.frame(dt); if (r != null) steps.push(r); } return steps; };

test('the steps: 1.5, 1.25, 1; the last one is what every phone drew before', () => {
  assert.deepEqual(PHONE_RATIOS, [1.5, 1.25, 1]);
  assert.equal(createPhoneRes().ratio, 1.5);
});

test('a phone that holds its frames keeps the sharpest step, also with an odd dropped frame', () => {
  const res = createPhoneRes();
  assert.deepEqual(run(res, 1 / 60, 120), []);
  // one dropped frame in ten (33 ms among 16.7 ms frames): the fast frames outweigh it
  for (let i = 0; i < 6000; i++) assert.equal(res.frame(i % 10 === 0 ? 0.0333 : 0.0167), null);
  assert.equal(res.ratio, 1.5);
  // a 120 Hz phone
  assert.deepEqual(run(createPhoneRes(), 1 / 120, 60), []);
});

test('a phone that keeps missing its frames steps down once per slow spell, to 1 and no further', () => {
  const res = createPhoneRes();
  const dt = 0.030; // 33 frames a second
  assert.ok(dt * 1000 > PHONE_SLOW_MS);
  const steps = [];
  let t = 0;
  for (; t < 60; t += dt) { const r = res.frame(dt); if (r != null) steps.push([+t.toFixed(1), r]); }
  assert.deepEqual(steps.map((s) => s[1]), [1.25, 1]);
  // not during the first seconds of play, then after the slow spell; the second step after the settle time and another spell
  assert.ok(steps[0][0] >= PHONE_GRACE_S + PHONE_SLOW_FOR_S - 0.1 && steps[0][0] < PHONE_GRACE_S + PHONE_SLOW_FOR_S + 0.5, `first step at ${steps[0][0]} s`);
  assert.ok(steps[1][0] - steps[0][0] >= PHONE_SETTLE_S + PHONE_SLOW_FOR_S - 0.1, `second step ${steps[1][0] - steps[0][0]} s later`);
  assert.equal(res.ratio, 1);
  assert.equal(res.atFloor, true);
  assert.deepEqual(run(res, dt, 120), [], 'at the floor nothing changes any more');
  assert.deepEqual(run(res, 1 / 60, 120), [], 'and it never goes back up');
  assert.equal(res.ratio, 1);
});

test('the start of play and long gaps are not counted', () => {
  const res = createPhoneRes();
  // slow frames only during the first seconds (the campus is being built): no step
  assert.deepEqual(run(res, 0.05, PHONE_GRACE_S - 0.1), []);
  assert.deepEqual(run(res, 1 / 60, 30), []);
  // the tab was away: one frame of many seconds is not a frame
  for (const gap of [0.5, 3, 600, NaN, 0, -1]) assert.equal(res.frame(gap), null);
  assert.equal(res.ratio, 1.5);
});

test('the engine: a phone draws up to the step, anything else at the low level draws at 1; a pinned size or ?pr= is left alone', () => {
  const src = readFileSync(new URL('../../src/engine/engine.js', import.meta.url), 'utf8');
  assert.match(src, /static pixelRatioFor\(q, lowCap = 1\) \{ return Math\.min\(devicePixelRatio \|\| 1, q === 'high' \? 2 : q === 'medium' \? 1\.5 : lowCap\); \}/);
  assert.match(src, /this\.phoneRes = isMobile && !this\.qualityPinned && this\.pixelRatioFixed == null \? createPhoneRes\(\) : null;/);
  assert.match(src, /const lowCap = this\.phoneRes \? this\.phoneRes\.ratio : \(this\.isMobile \? PHONE_RATIOS\[0\] : 1\);/);
  // the step is applied only while playing, visible, at the low level, and while nobody else set the renderer's size
  assert.match(src, /if \(this\.phoneRes && this\.quality === 'low' && this\.playing && document\.visibilityState === 'visible' && this\.renderer\.getPixelRatio\(\) === this\._ownRatio\) \{\s*if \(this\.phoneRes\.frame\(rawDt\) != null\) \{ this\.renderer\.setPixelRatio\(this\.pixelRatio\(\)\); this\.resize\(\); \}/);
});
