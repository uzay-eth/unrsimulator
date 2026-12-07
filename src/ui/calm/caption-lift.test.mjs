// The big caption (a place name after a jump from search) against the controls on a phone: issue #39.
// src/ui/caption.js decides the lift; src/ui/hud.js measures. Boxes of the controls as measured in the running game at
// 390x844 (public settings, free walk): chat pill 10,564 to 135,608; snow row 258,489 to 372,514; Throw button
// 306,520 to 372,586. (This file sits here because the test script globs src/ui/calm/*.test.mjs.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { captionLift } from '../caption.js';

const CHAT = { left: 10, top: 564, right: 135, bottom: 608 };
const SNOW_ROW = { left: 258, top: 489, right: 372, bottom: 514 }, THROW = { left: 306, top: 520, right: 372, bottom: 586 };
const TRACKER = { left: 62, top: 118, right: 246, bottom: 165 }, MAP = { left: 266, top: 12, right: 378, bottom: 124 };
const ALL = [CHAT, SNOW_ROW, THROW, TRACKER, MAP];
const GAP = 8;
const lifted = (box, lift) => ({ ...box, top: box.top - lift, bottom: box.bottom - lift });
const near = (a, b) => a.left < b.right + GAP && a.right > b.left - GAP && a.top < b.bottom + GAP && a.bottom > b.top - GAP;

test('a short caption that touches nothing stays where it is', () => {
  const box = { left: 150, top: 567, right: 240, bottom: 591 }; // "The Quad", one line, between the chat pill and the Throw button
  assert.equal(captionLift({ box, obstacles: ALL }), 0);
});

test('a long place name on a 390 px phone: lifted clear of the Chat bar, the snow row and the Throw button', () => {
  // "Mathewson-IGT Knowledge Center": two lines across 80 % of the width, bottom at 30 % of the height (591)
  const box = { left: 39, top: 543, right: 351, bottom: 591 };
  assert.ok(near(box, CHAT) && near(box, THROW), 'at its usual place it is on the chat pill and the Throw button');
  const lift = captionLift({ box, obstacles: ALL });
  assert.ok(lift > 0);
  const at = lifted(box, lift);
  for (const o of ALL) assert.ok(!near(at, o), 'clear of every control by one gap');
  assert.equal(at.bottom, SNOW_ROW.top - GAP, 'it sits just above the highest control in its way, no higher');
});

test('three lines (the old half-width wrap) are lifted the same way', () => {
  const box = { left: 98, top: 519, right: 293, bottom: 591 };
  const at = lifted(box, captionLift({ box, obstacles: ALL }));
  for (const o of ALL) assert.ok(!near(at, o));
});

test('no free band on a very small screen: the caption stays (it is on screen for a few seconds and takes no taps)', () => {
  const box = { left: 20, top: 150, right: 300, bottom: 222 };
  const wall = [{ left: 0, top: 60, right: 320, bottom: 140 }, { left: 0, top: 200, right: 320, bottom: 260 }];
  assert.equal(captionLift({ box, obstacles: wall, ceil: 0 }), 0);
});

test('it never goes above the top of the screen, and an obstacle beside it does not count', () => {
  const box = { left: 100, top: 30, right: 300, bottom: 78 };
  assert.equal(captionLift({ box, obstacles: [{ left: 0, top: 40, right: 400, bottom: 100 }], ceil: 0 }), 0, 'the only free band would be off the top');
  assert.equal(captionLift({ box, obstacles: [{ left: 320, top: 0, right: 400, bottom: 400 }] }), 0, 'beside it, more than a gap away');
});

// ---- after the review of PR #217: the safe area's top, whole-pixel lifts, the quick bar ----

// 360x640 with the Adventurer look, free walk, as measured in the running game (main a9fc98c5, public settings)
const A360 = {
  qbar: { left: 25, top: 330, right: 335, bottom: 384 }, chat: { left: 10, top: 278, right: 133.4, bottom: 322 },
  carry: { left: 227.9, top: 220.6, right: 342, bottom: 246 }, throwBtn: { left: 276, top: 252, right: 342, bottom: 318 },
  tracker: { left: 62, top: 118, right: 226, bottom: 165.3 }, map: { left: 236, top: 12, right: 348, bottom: 124 },
  clock: { left: 12, top: 12, right: 161.7, bottom: 56 }, bar: { left: 12, top: 62, right: 219, bottom: 116 },
  run: { left: 272, top: 462, right: 332, bottom: 522 }, emote: { left: 194, top: 490, right: 250, bottom: 546 },
};
// 320x568, free walk, as measured the same way
const P320 = [
  { left: 10, top: 288, right: 131.4, bottom: 332 }, { left: 187.9, top: 212.6, right: 302, bottom: 238 }, { left: 236, top: 244, right: 302, bottom: 310 },
  { left: 62, top: 118, right: 186, bottom: 165.3 }, { left: 196, top: 12, right: 308, bottom: 124 }, { left: 12, top: 12, right: 161.7, bottom: 56 },
  { left: 12, top: 62, right: 219, bottom: 116 }, { left: 240, top: 406, right: 292, bottom: 458 }, { left: 168, top: 430, right: 218, bottom: 480 }, { left: 26, top: 410, right: 154, bottom: 538 },
];
// the smallest whole-pixel lift that is clear, tried one pixel at a time (what captionLift must agree with)
function bruteLift(box, obstacles, ceil) {
  const clearAt = (lift) => box.top - lift >= ceil && !obstacles.some((o) => near(lifted(box, lift), o));
  if (clearAt(0)) return 0;
  for (let l = 1; box.top - l >= ceil; l++) if (clearAt(l)) return l;
  return 0;
}

test('the Adventurer quick bar (360x640): a caption on it is lifted clear of it, or stays when no band is free', () => {
  const all = Object.values(A360);
  // two lines at the usual place (bottom at 30 % of the height): exactly one gap above the quick bar, so it stays
  const two = { left: 36, top: 392, right: 324, bottom: 448 };
  assert.equal(captionLift({ box: two, obstacles: all }), 0);
  // a narrower caption that reaches down onto the quick bar goes up above it, and above the chat pill it then meets
  const onBar = { left: 30, top: 350, right: 130, bottom: 374 };
  assert.ok(near(onBar, A360.qbar));
  const lift = captionLift({ box: onBar, obstacles: all });
  const at = lifted(onBar, lift);
  assert.ok(lift > 0 && Number.isInteger(lift));
  for (const [n, o] of Object.entries(A360)) assert.ok(!near(at, o), 'clear of the ' + n);
  assert.equal(lift, bruteLift(onBar, all, 0));
  // three lines across the screen meet the quick bar and every band above is taken: it stays
  const three = { left: 36, top: 364, right: 324, bottom: 448 };
  assert.ok(near(three, A360.qbar));
  assert.equal(captionLift({ box: three, obstacles: all }), bruteLift(three, all, 0));
});

test('a notch: the caption never goes above the safe area\'s top', () => {
  // constructed (not measured): 393x852 with a 59 px top inset, an open chat panel across the middle
  const SAT = 59;
  const clock = { left: 12, top: 71, right: 178, bottom: 115 }, bar = { left: 12, top: 121, right: 219, bottom: 175 };
  const tracker = { left: 62, top: 177, right: 246, bottom: 224 }, map = { left: 269, top: 71, right: 381, bottom: 183 };
  const chatOpen = { left: 10, top: 250, right: 383, bottom: 700 };
  const obstacles = [clock, bar, tracker, map, chatOpen];
  const box = { left: 39, top: 520, right: 354, bottom: 568 };
  // with the screen's top as the limit the only clear band is the notch itself
  const inNotch = captionLift({ box, obstacles, ceil: 0 });
  assert.ok(inNotch > 0 && box.top - inNotch < SAT, 'without the safe area the lift would put it at ' + (box.top - inNotch));
  // with the safe area's top as the limit it stays where it was
  assert.equal(captionLift({ box, obstacles, ceil: SAT }), 0);
  // and where a band under the notch is free, it is used and the top stays under the notch
  const free = [clock, map, { left: 10, top: 400, right: 383, bottom: 700 }];
  const lift = captionLift({ box, obstacles: free, ceil: SAT });
  assert.equal(lift, box.bottom - (400 - GAP));
  assert.ok(box.top - lift >= SAT);
});

test('whole pixels: the rounded lift is the one that is checked', () => {
  // the reviewer's case: 50.2 px would be clear with the top at 0.3, the rounded 51 px puts the top at -0.5
  const box = { left: 100, top: 50.5, right: 300, bottom: 100.5 };
  const lift = captionLift({ box, obstacles: [{ left: 0, top: 58.3, right: 400, bottom: 120 }], ceil: 0 });
  assert.ok(box.top - lift >= 0, 'top at ' + (box.top - lift));
  assert.equal(lift, 0);
  // a fractional obstacle above: rounding up may not push the caption onto it
  const b2 = { left: 100, top: 300.2, right: 300, bottom: 348.2 };
  const obs = [{ left: 0, top: 340.5, right: 400, bottom: 380 }, { left: 0, top: 200, right: 400, bottom: 275.9 }];
  const l2 = captionLift({ box: b2, obstacles: obs, ceil: 0 });
  assert.equal(l2, bruteLift(b2, obs, 0));
  if (l2) for (const o of obs) assert.ok(!near(lifted(b2, l2), o));
});

test('the sweep: three measured phones, one to three lines, with and without a notch: always the smallest clear whole-pixel lift', () => {
  const screens = { '390x844': [ALL, 844, 390], '360x640 Adventurer': [Object.values(A360), 640, 360], '320x568': [P320, 568, 320] };
  let lifts = 0, stays = 0;
  for (const [name, [obstacles, H, W]] of Object.entries(screens)) for (const ceil of [0, 47, 59]) for (const lines of [1, 2, 3]) for (const wFrac of [0.3, 0.5, 0.8]) for (const dy of [0, 0.4, -37.5, 60.3]) {
    const w = W * wFrac, h = 28 * lines, bottom = H * 0.7 + dy;
    const box = { left: (W - w) / 2, top: bottom - h, right: (W + w) / 2, bottom };
    const lift = captionLift({ box, obstacles, ceil });
    const tag = `${name}, ceil ${ceil}, ${lines} lines, ${wFrac} wide, dy ${dy}`;
    assert.equal(lift, bruteLift(box, obstacles, ceil), tag);
    if (lift) { lifts++; assert.ok(Number.isInteger(lift) && box.top - lift >= ceil, tag); for (const o of obstacles) assert.ok(!near(lifted(box, lift), o), tag); } else stays++;
  }
  assert.ok(lifts > 20 && stays > 20, `the sweep has both cases (${lifts} lifted, ${stays} stay)`);
});
