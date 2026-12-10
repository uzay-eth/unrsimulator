// The top of a phone screen is one lane (docs/designs/phone-hud.md, 4): src/ui/calm/phone/top-lane.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planTopLane, laneProblems, laneBoxes, below } from './phone/top-lane.js';

// Still 21 (docs/designs/first-10-min/phone/21-controls-help.jpg, 390x844 drawn at 2x), measured in CSS pixels.
const STILL21 = {
  vw: 390, vh: 844,
  fixed: [
    { id: 'clock', left: 12, top: 13, right: 170, bottom: 55 },
    { id: 'levelbar', left: 12, top: 62, right: 181, bottom: 107 },
    { id: 'scrolls', left: 12, top: 114, right: 55, bottom: 156 },
    { id: 'tracker', left: 62, top: 115, right: 253, bottom: 175 },
    { id: 'map', left: 266, top: 12, right: 378, bottom: 123 },
    { id: 'place', left: 282, top: 132, right: 361, bottom: 159 },
  ],
  busker: { id: 'busker', left: 43, top: 180, right: 347, bottom: 216 },
  banner: { id: 'banner', left: 120, top: 205, right: 270, bottom: 265 },
};

test('still 21 as drawn today: the busker bar lies on the level-up banner', () => {
  const p = laneProblems([...STILL21.fixed, STILL21.busker, STILL21.banner], { vw: 390, vh: 844 });
  assert.ok(p.includes('busker on banner'), p.join('; '));
});

test('still 21 planned: busker bar under the tracker, banner under the busker bar, one gap each, nothing on anything', () => {
  const { busker: b, banner: n } = STILL21;
  const input = {
    vw: 390, vh: 844, fixed: STILL21.fixed,
    busker: { left: b.left, right: b.right, h: b.bottom - b.top },
    transients: [{ id: 'banner', left: n.left, right: n.right, h: n.bottom - n.top }],
  };
  const plan = planTopLane(input);
  assert.equal(plan.buskerTop, 175 + 8);
  assert.equal(plan.tops.banner, 175 + 8 + 36 + 8);
  assert.deepEqual(plan.wait, []);
  assert.deepEqual(laneProblems(laneBoxes(input, plan), { vw: 390, vh: 844 }), []);
});

test('below: only boxes met side to side push a box down', () => {
  const boxes = [{ left: 0, right: 100, top: 0, bottom: 50 }, { left: 200, right: 300, top: 0, bottom: 400 }];
  assert.equal(below(10, 90, boxes, 8), 58);
  assert.equal(below(100, 200, boxes, 8), 8); // touching edges do not meet
  assert.equal(below(150, 250, boxes, 8), 408);
});

test('a toast with no room above the middle waits (shown after the banner), and takes no room', () => {
  const input = {
    vw: 390, vh: 844, fixed: [{ id: 'card', left: 12, top: 180, right: 378, bottom: 300 }],
    busker: { left: 43, right: 347, h: 54 },
    transients: [{ id: 'banner', left: 120, right: 270, h: 80 }, { id: 'toast', left: 30, right: 360, h: 40 }],
  };
  const plan = planTopLane(input);
  assert.equal(plan.buskerTop, 308);
  assert.equal(plan.tops.banner, undefined);
  assert.equal(plan.tops.toast, 370); // the banner waits; the toast takes the room
  assert.deepEqual(plan.wait, ['banner']);
  const later = planTopLane({ ...input, transients: [{ id: 'banner', left: 120, right: 270, h: 80 }, { id: 'toast', left: 30, right: 360, h: 60 }] });
  assert.deepEqual(later.wait, ['banner', 'toast']);
});

// The sweep: phones 320/360/375/390 wide, the lane's things in every combination, boxes as the phone CSS draws them.
const PHONES = [[320, 568], [360, 640], [375, 667], [390, 844]];
function scene(vw, vh, { tracker, busker, card, golem, buff }) {
  const fixed = [
    { id: 'clock', left: 12, top: 12, right: 170, bottom: 56 },
    { id: 'levelbar', left: 12, top: 62, right: 172, bottom: 106 },
    { id: 'map', left: vw - 124, top: 12, right: vw - 12, bottom: 124 },
    { id: 'place', left: vw - 110, top: 132, right: vw - 26, bottom: 160 },
  ];
  if (tracker && !golem) fixed.push({ id: 'scrolls', left: 12, top: 114, right: 56, bottom: 158 }, { id: 'tracker', left: 62, top: 114, right: 62 + Math.min(190, 0.48 * vw), bottom: 176 });
  if (golem) fixed.push({ id: 'golem', left: 12, top: 114, right: 12 + Math.min(236, vw - 112 - 42), bottom: 172 });
  if (card && !golem) fixed.push({ id: 'card', left: 12, top: 180, right: vw - 12, bottom: 282 });
  if (buff) fixed.push({ id: 'buff', left: vw - 10 - 150, top: 224, right: vw - 10, bottom: 252 });
  const bw = Math.min(330, vw - 14);
  return {
    vw, vh, fixed,
    busker: busker ? { left: (vw - bw) / 2, right: (vw + bw) / 2, h: 54 } : null,
    transients: [
      { id: 'banner', left: vw / 2 - 110, right: vw / 2 + 110, h: 84 },
      { id: 'toast', left: 16, right: vw - 16, h: 40 },
      { id: 'hunt', left: 12, right: vw - 12, h: 46 },
    ],
  };
}
test('sweep: no two boxes of the lane intersect and nothing leaves the screen, every phone, every combination', () => {
  let placed = 0, waited = 0;
  for (const [vw, vh] of PHONES) {
    for (let m = 0; m < 32; m++) {
      const flags = { tracker: !!(m & 1), busker: !!(m & 2), card: !!(m & 4), golem: !!(m & 8), buff: !!(m & 16) };
      const input = scene(vw, vh, flags);
      const plan = planTopLane(input);
      const boxes = laneBoxes(input, plan);
      // the fixed boxes are drawn by their own CSS (not this plan): only pairs with a planned box count here
      const mine = laneProblems(boxes, { vw, vh }).filter((s) => /busker|banner|toast|hunt/.test(s));
      assert.deepEqual(mine, [], `${vw}x${vh} ${JSON.stringify(flags)}`);
      for (const t of input.transients) {
        if (plan.tops[t.id] != null) { placed++; assert.ok(plan.tops[t.id] + t.h <= vh / 2, `${t.id} past the middle`); }
        else waited++;
      }
      // a transient never sits above a persistent thing it meets side to side: the lane reads top to bottom
      for (const t of input.transients) if (plan.tops[t.id] != null) {
        for (const f of input.fixed) if (f.left < t.right && f.right > t.left) assert.ok(plan.tops[t.id] >= f.bottom + 8, `${t.id} above ${f.id}`);
      }
    }
  }
  assert.ok(placed > 0 && waited > 0);
});

test('the banner is placed in the plain still-21 case on phones 667 px tall or more; on shorter ones it waits', () => {
  for (const [vw, vh] of PHONES) {
    const plan = planTopLane(scene(vw, vh, { tracker: true, busker: true }));
    if (vh >= 667) assert.ok(plan.tops.banner != null, `${vw}x${vh}`);
    else assert.deepEqual(plan.wait.slice(0, 1), ['banner']);
  }
});

// Desktop 1440x900, measured in the running game (release 88 build of this branch, visitor next to Juno): the busker
// bar is drawn over the calm clock at the top centre. Each box keeps its own top (`start`) unless it meets something.
const DESK = {
  clock: { id: 'clock', left: 618, top: 16, right: 822, bottom: 56 },
  menu: { id: 'menu', left: 1222, top: 16, right: 1266, bottom: 60 },
  map: { id: 'map', left: 1276, top: 16, right: 1424, bottom: 164 },
  place: { id: 'place', left: 1276, top: 172, right: 1424, bottom: 202 },
  busker: { id: 'busker', left: 551, top: 12, right: 889, bottom: 56 },
  toast: { id: 'toast', left: 583, top: 68, right: 857, bottom: 108 },
  banner: { id: 'banner', left: 618, top: 229, right: 822, bottom: 308 },
};
test('desktop today: the busker bar lies on the clock', () => {
  assert.ok(laneProblems(Object.values(DESK), { vw: 1440, vh: 900 }).includes('clock on busker'));
});
test('desktop planned: the busker bar goes under the clock, the toast under the bar, the banner keeps its place', () => {
  const t = (b) => ({ id: b.id, left: b.left, right: b.right, h: b.bottom - b.top, start: b.top });
  const input = {
    vw: 1440, vh: 900, fixed: [DESK.clock, DESK.menu, DESK.map, DESK.place],
    busker: t(DESK.busker), transients: [t(DESK.banner), t(DESK.toast)],
  };
  const plan = planTopLane(input);
  assert.equal(plan.buskerTop, 64);
  assert.equal(plan.tops.banner, 229);
  assert.equal(plan.tops.toast, 64 + 44 + 8);
  assert.deepEqual(laneProblems(laneBoxes(input, plan), { vw: 1440, vh: 900 }), []);
  // nothing in the way: every box keeps the top its own CSS gives it
  const alone = planTopLane({ vw: 1440, vh: 900, fixed: [DESK.map], busker: t(DESK.busker), transients: [t(DESK.toast)] });
  assert.equal(alone.buskerTop, 12);
  assert.equal(alone.tops.toast, 68);
});

test('a party invite never waits: with no room above the middle it is still placed, below the lane', () => {
  // 320x568 by Juno with the tracker up: the lane already ends near the middle of the screen
  const fixed = [{ left: 12, top: 12, right: 170, bottom: 56 }, { left: 62, top: 115, right: 253, bottom: 175 }];
  const busker = { left: 37, right: 283, h: 54 };
  const invite = { id: 'invite', left: 20, right: 300, h: 96, must: true };
  const toast = { id: 'toast', left: 60, right: 260, h: 60 };
  const plan = planTopLane({ vw: 320, vh: 568, fixed, busker, transients: [invite, toast] });
  assert.equal(plan.wait.includes('invite'), false, 'the invite is drawn');
  assert.equal(plan.tops.invite, plan.buskerTop + busker.h + 8, 'one gap under the bar');
  assert.ok(plan.tops.invite + invite.h > 568 / 2, 'this case is past the middle (else the test proves nothing)');
  assert.deepEqual(plan.wait, ['toast'], 'the toast waits as before');
  // without `must` the same box waits
  assert.deepEqual(planTopLane({ vw: 320, vh: 568, fixed, busker, transients: [{ ...invite, must: false }] }).wait, ['invite']);
});
