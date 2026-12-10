// Phone HUD item 3 (docs/designs/phone-hud.md): resting chat lines are readable 4 s, fade 0.4 s, then take no room.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lineState, lineKeys, createLineClock, CHAT_HOLD_MS, CHAT_FADE_MS } from './phone/chat-fade.js';

test('a line seen at t is shown until t + 4 s, fades for 0.4 s, then is gone', () => {
  assert.equal(CHAT_HOLD_MS, 4000);
  assert.equal(CHAT_FADE_MS, 400);
  const t = 10000;
  assert.equal(lineState(t, t), 'shown');
  assert.equal(lineState(t, t + 3999), 'shown');
  assert.equal(lineState(t, t + 4000), 'fading');
  assert.equal(lineState(t, t + 4399), 'fading');
  assert.equal(lineState(t, t + 4400), 'gone');
  assert.equal(lineState(t, t + 60000), 'gone');
  assert.equal(lineState(undefined, t), 'shown', 'no time yet: shown');
});

test('reduced motion: no fade, just gone after 4 s', () => {
  assert.equal(lineState(0, 3999, { reduced: true }), 'shown');
  assert.equal(lineState(0, 4000, { reduced: true }), 'gone');
});

test('a re-render does not restart a line\'s clock; a new line has its own', () => {
  const clock = createLineClock();
  const k1 = lineKeys(['7|Ananya: hi', '9|Megan: lots of people']);
  assert.deepEqual(clock.stamp(k1, 1000), [1000, 1000]);
  // chat.js clears and re-appends the same lines (new DOM nodes, same words) 3 s later, plus one new line
  const k2 = lineKeys(['7|Ananya: hi', '9|Megan: lots of people', '7|Ananya: nice one']);
  const t2 = clock.stamp(k2, 4000);
  assert.deepEqual(t2, [1000, 1000, 4000]);
  assert.equal(lineState(t2[0], 5000), 'fading');
  assert.equal(lineState(t2[2], 5000), 'shown');
  // the old lines do not flash back on a later re-render
  const t3 = clock.stamp(k2, 9000);
  assert.equal(lineState(t3[0], 9000), 'gone');
  assert.equal(lineState(t3[2], 9000), 'gone');
});

test('the same words said again are a new line with a new clock', () => {
  const clock = createLineClock();
  clock.stamp(lineKeys(['7|Ananya: hi']), 0);
  const t = clock.stamp(lineKeys(['7|Ananya: hi', '7|Ananya: hi']), 6000);
  assert.deepEqual(t, [0, 6000]);
  assert.equal(lineState(t[0], 6000), 'gone');
  assert.equal(lineState(t[1], 6000), 'shown');
});

test('lines on screen when play starts fade 4 s after first seen; keys long off screen are forgotten', () => {
  const clock = createLineClock({ forgetMs: 1000 });
  const [a] = clock.stamp(lineKeys(['x|old line']), 50000);
  assert.equal(lineState(a, 53999), 'shown');
  assert.equal(lineState(a, 54500), 'gone');
  clock.stamp(lineKeys(['y|other']), 52000);
  assert.equal(clock.size, 1, 'the old key, unseen for 2 s, is dropped');
});
