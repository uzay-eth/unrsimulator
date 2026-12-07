// Phones: the Help and loading chips against the controls (issue #164, and #179 for the desktop loading chip).
// corner.js takes the boxes of the controls drawn at the moment (`floors`): a chip never touches one, nor comes within
// one gap of it. The boxes of the first four tests are the ones measured in the running game (docs/wave2/ui/corner/,
// tools/qa/corner.mjs); the sweep and the tests after it are constructed from the CSS rules they name.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { planCorner, planDesktopLoad } from './corner.js';
import { helpCountdown, createHelpHint } from '../help.js';

const GAP = 8;
const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const near = (a, b) => overlap({ left: a.left - GAP, top: a.top - GAP, right: a.right + GAP, bottom: a.bottom + GAP }, b);
const HELP = { w: 86, h: 40, iconW: 40 };
const helpBox = (p, help = HELP) => ({ left: p.helpLeft, top: p.helpTop, right: p.helpLeft + (p.helpIcon ? help.iconW : help.w), bottom: p.helpTop + help.h });
const loadBox = (p, load) => ({ left: load.left, top: p.loadTop, right: load.right, bottom: p.loadTop + load.h });

// The boxes of the three tests below were measured on a first visit with the campus still
// loading (Chromium with a phone profile).
// The HUD rounds the tops it sets to whole pixels, so a top of 173.3 here is drawn at 173.
const BAR = { left: 12, top: 62, right: 219, bottom: 116 };
// A chip's size is passed as its offsetWidth and offsetHeight (whole pixels): the loading chip, drawn 22.8 px tall, is
// 23; the Help chip, drawn 84.8 x 40, is 85 x 40 (with the Adventurer look 90.1 x 40.5: 90 x 41).
const LOAD_H = 23;
const HELP_M = { w: 85, h: 40, iconW: 40 };

test('320x568, free walk, campus loading: the Help chip no longer sits on the snow row', () => {
  // main: Help at 223,204..307.8,244 on the snow carry row 187.9,212.6..302,238 (79 x 25.4 px)
  const clock = { left: 12, top: 12, right: 161.7, bottom: 56 };
  const right = { top: 145.5, edge: 308 }, tracker = { left: 62, top: 118, right: 186, bottom: 165.3 };
  const load = { left: 148.8, top: 173, right: 308, bottom: 195.8, h: LOAD_H };
  const carry = { left: 187.9, top: 212.6, right: 302, bottom: 238 }, throwBtn = { left: 236, top: 244, right: 302, bottom: 310 };
  const chat = { left: 10, top: 288, right: 131.4, bottom: 332 }, run = { left: 240, top: 406, right: 292, bottom: 458 };
  const floors = [carry, throwBtn, chat, run];
  const p = planCorner({ clock, bar: BAR, load, help: HELP_M, menuLeft: 142, right, tracker, floors });
  assert.equal(p.loadTop, tracker.bottom + GAP, 'the loading chip is under the tracker, above the snow row');
  assert.equal(Math.round(p.loadTop), 173, 'where it was measured');
  assert.ok(!near(loadBox(p, load), carry));
  assert.equal(p.helpHidden, true, 'no room left for the Help chip: it waits (Help is in the Menu)');
  // without the controls in the way (the old call) the chip would be where main put it
  assert.equal(Math.round(planCorner({ clock, bar: BAR, load, help: HELP_M, menuLeft: 142, right, tracker }).helpTop), 204);
  // once the campus has loaded, the chip has the room above the snow row
  const loaded = planCorner({ clock, bar: BAR, help: HELP_M, menuLeft: 142, right, tracker, floors });
  assert.equal(loaded.helpHidden, undefined);
  assert.ok(!near(helpBox(loaded, HELP_M), carry) && !near(helpBox(loaded, HELP_M), tracker));
});

test('844x390 landscape with a notch: the Help chip takes the clock\'s row instead of the Run button', () => {
  // main: Help at 700,185..784.8,225 under the map and the loading chip, 52 x 6 px into the Run button (717,219..769,271)
  const clock = { left: 59, top: 12, right: 208.7, bottom: 56 }, bar = { left: 59, top: 62, right: 266, bottom: 116 };
  const menu = { left: 619, top: 12, right: 663, bottom: 56 };
  const right = { top: 145.5, edge: 785 }, load = { left: 625.8, top: 154, right: 785, bottom: 176.8, h: LOAD_H };
  const tracker = { left: 109, top: 112, right: 319, bottom: 159.3 };
  const run = { left: 717, top: 219, right: 769, bottom: 271 }, emote = { left: 645, top: 243, right: 695, bottom: 293 };
  const carry = { left: 506.9, top: 253.6, right: 621, bottom: 279 }, throwBtn = { left: 563, top: 285, right: 621, bottom: 343 };
  const chat = { left: 293, top: 315, right: 559, bottom: 359 }, stick = { left: 73, top: 243, right: 181, bottom: 351 };
  const floors = [run, emote, carry, throwBtn, chat, stick];
  // the old call (no controls): the chip where main drew it
  assert.equal(Math.round(planCorner({ clock, bar, load, help: HELP_M, menuLeft: menu.left, right, tracker }).helpTop), 185);
  const p = planCorner({ clock, bar, load, help: HELP_M, menuLeft: menu.left, right, tracker, floors });
  assert.equal(Math.round(p.loadTop), 154, 'the loading chip stays under the place name');
  const hb = helpBox(p, HELP_M);
  assert.equal(hb.left, clock.right + GAP, 'beside the clock');
  assert.equal(hb.top, 14);
  assert.ok(hb.top >= clock.top && hb.bottom <= clock.bottom, 'in the clock\'s row');
  assert.ok(hb.right + GAP <= menu.left, 'clear of the Menu button');
  for (const f of [...floors, bar, loadBox(p, load)]) assert.ok(!near(hb, f));
  // constructed: a place name of four lines pushes the column down onto the Run button: the loading chip waits, Help
  // stays in the clock's row
  const long = planCorner({ clock, bar, load, help: HELP_M, menuLeft: menu.left, right: { top: 188, edge: 785 }, tracker, floors });
  assert.equal(long.loadHidden, true);
  assert.equal(long.helpLeft, clock.right + GAP);
  // constructed: the Talk prompt holds the top centre: the chip keeps clear of it too, or waits
  const talk = { left: 240, top: 12, right: 560, bottom: 60 };
  assert.equal(planCorner({ clock, bar, load, help: HELP_M, menuLeft: menu.left, right, tracker, floors: [...floors, talk] }).helpHidden, true);
});

test('844x390 landscape, a place name of three lines (Mathewson-IGT Knowledge Center): Help leaves the Run button', () => {
  // main: Help at 747,212..831.8,252, 52 x 12 px into the Run button (764,240..816,292)
  const clock = { left: 12, top: 12, right: 161.7, bottom: 56 }, menu = { left: 666, top: 12, right: 710, bottom: 56 };
  const right = { top: 172.5, edge: 832 }, load = { left: 672.8, top: 181, right: 832, bottom: 203.8, h: LOAD_H };
  const tracker = { left: 62, top: 112, right: 272, bottom: 159.3 };
  const run = { left: 764, top: 240, right: 816, bottom: 292 }, emote = { left: 692, top: 264, right: 742, bottom: 314 };
  const carry = { left: 553.9, top: 274.6, right: 668, bottom: 300 }, throwBtn = { left: 610, top: 306, right: 668, bottom: 364 };
  const chat = { left: 246, top: 336, right: 606, bottom: 380 }, stick = { left: 26, top: 264, right: 134, bottom: 372 };
  const floors = [run, emote, carry, throwBtn, chat, stick];
  assert.equal(Math.round(planCorner({ clock, bar: BAR, load, help: HELP_M, menuLeft: menu.left, right, tracker }).helpTop), 212, 'the old call: where main drew it');
  const p = planCorner({ clock, bar: BAR, load, help: HELP_M, menuLeft: menu.left, right, tracker, floors });
  assert.equal(Math.round(p.loadTop), 181, 'the loading chip keeps its place: the Run button is 36 px below it');
  assert.ok(!near(loadBox(p, load), run));
  const hb = helpBox(p, HELP_M);
  assert.equal(Math.round(hb.left), 170); assert.equal(hb.top, 14); // measured on the branch: 170,14..254.8,54
  for (const f of [...floors, BAR, loadBox(p, load)]) assert.ok(!near(hb, f));
});

test('360x640 with the Adventurer quick bar: the Help chip keeps off the snow row', () => {
  // main: Help at 258,204..348.1,244.5 on the snow carry row 227.9,220.6..342,246 (84 x 23.9 px)
  const clock = { left: 12, top: 12, right: 161.7, bottom: 56 }, help = { w: 90, h: 41, iconW: 40 };
  const right = { top: 145.5, edge: 348 }, tracker = { left: 62, top: 118, right: 226, bottom: 165.3 };
  const load = { left: 188.8, top: 173, right: 348, bottom: 195.8, h: LOAD_H };
  const carry = { left: 227.9, top: 220.6, right: 342, bottom: 246 }, throwBtn = { left: 276, top: 252, right: 342, bottom: 318 };
  const qbar = { left: 25, top: 330, right: 335, bottom: 384 }, chat = { left: 10, top: 278, right: 133.4, bottom: 322 };
  const p = planCorner({ clock, bar: BAR, load, help, menuLeft: 182, right, tracker, floors: [carry, throwBtn, qbar, chat] });
  assert.equal(Math.round(p.loadTop), 173);
  assert.ok(!near(loadBox(p, load), carry));
  assert.equal(p.helpHidden, true);
  assert.equal(Math.round(planCorner({ clock, bar: BAR, load, help, menuLeft: 182, right, tracker }).helpTop), 204, 'the old call: where main drew it');
});

test('the sweep: phones 320 to 390 wide and both landscapes, with the controls: no chip touches anything', () => {
  for (const [W, H] of [[320, 568], [360, 640], [375, 667], [390, 844], [844, 390], [667, 375]]) for (const lines of [0, 1, 2, 3]) for (const loading of [false, true])
    for (const trackerH of [0, 47, 64]) for (const need of [Infinity, 287, 192]) for (const scoop of [false, true]) {
      const tag = `${W}x${H}, ${lines} place lines, loading ${loading}, tracker ${trackerH}, year chip ${need}, scoop ${scoop}`;
      const land = W > H;
      const clock = { left: 12, top: 12, right: 178, bottom: 56 }, bar = { left: 12, top: 62, right: 219, bottom: 116 };
      const map = { left: W - 124, top: 12, right: W - 12, bottom: 124 };
      const place = lines ? { left: W - 124, top: 132, right: W - 12, bottom: 132 + 14 * lines } : null;
      const menu = { left: W - 124 - 10 - 44, top: 12, right: W - 124 - 10, bottom: 56 };
      const load = loading ? { left: W - 12 - 170, top: 64, right: W - 12, bottom: 87, h: 23 } : null;
      const trackerW = Math.min(land ? 210 : 184, W - (land ? 320 : 196));
      const tracker = trackerH ? { left: 62, top: land ? 112 : 118, right: 62 + trackerW, bottom: (land ? 112 : 118) + trackerH } : null;
      // the right thumb's column as src/ui/ui.css and src/snow/snow.css place it: the snow row and buttons 190 px up,
      // the Run button's top 178 px up, the chat pill on the left
      const snowTop = H - 190 - (scoop ? 163 : 97);
      const floors = [
        { left: W - 132, top: snowTop, right: W - 18, bottom: snowTop + 25 }, { left: W - 84, top: H - 190 - 66, right: W - 18, bottom: H - 190 },
        { left: W - 88, top: H - 178, right: W - 28, bottom: H - 118 }, { left: W - 166, top: H - 150, right: W - 110, bottom: H - 94 },
        { left: 10, top: H - 280, right: 135, bottom: H - 236 },
      ];
      const right = { top: place ? place.bottom : map.bottom, edge: W - 12 };
      const p = planCorner({ clock, bar, load, help: HELP, need, menuLeft: menu.left, right, tracker, floors });
      const fixed = { clock, bar, map, menu, ...(place ? { place } : {}), ...(tracker ? { tracker } : {}) };
      let lb = null;
      if (load && !p.loadHidden) {
        lb = loadBox(p, load);
        for (const [n, b] of Object.entries(fixed)) assert.ok(!overlap(lb, b), `${tag}: loading chip on the ${n}`);
        for (const f of floors) assert.ok(!near(lb, f), `${tag}: loading chip within a gap of a control`);
        assert.ok(lb.bottom + GAP <= need && lb.left >= 0 && lb.right <= W && lb.bottom <= H, tag + ': loading chip in its room');
      } else if (load) assert.equal(p.loadTop, undefined, tag);
      if (p.helpHidden) { assert.equal(p.helpTop, undefined, tag); continue; }
      const hb = helpBox(p);
      for (const [n, b] of Object.entries(fixed)) assert.ok(!overlap(hb, b), `${tag}: Help chip on the ${n}`);
      for (const f of floors) assert.ok(!near(hb, f), `${tag}: Help chip within a gap of a control`);
      if (lb) assert.ok(!overlap(hb, lb), tag + ': Help chip on the loading chip');
      assert.ok(hb.bottom + GAP <= need && hb.left >= 0 && hb.right <= W && hb.bottom <= H, tag + ': Help chip in its room');
    }
});

test('no MMO bar: the old column keeps off the controls too, and falls back to the clock\'s row', () => {
  const clock = { left: 12, top: 12, right: 142, bottom: 56 };
  assert.equal(planCorner({ clock, help: HELP, menuLeft: 400 }).helpTop, 64);
  const chat = { left: 10, top: 96, right: 135, bottom: 140 };
  const p = planCorner({ clock, help: HELP, menuLeft: 400, floors: [chat] });
  assert.equal(p.helpLeft, clock.right + GAP);
  assert.equal(p.helpTop, 14);
});

// A selected person's panel (.tgt, src/ui/adventurer.css): on a phone in portrait across the screen (left and right
// 10 px), in landscape at the top centre (290 px wide); on desktop at the right, top 258, 290 px wide. Measured on
// main 507cb254 at 390x844 with the Adventurer look: 10,234-380,332.8 (98.8 tall: the head, one line, the buttons);
// there the Help chip (288,204-378.1,244.5) was 10.5 px into it (docs/wave2/ui/corner/). Two rows of buttons: 120.
const TGT_H = 98.8;

test('.tgt, a phone in portrait (390x844, MMO bar): no chip comes within a gap of the selected person\'s panel', () => {
  const clock = { left: 12, top: 12, right: 161.7, bottom: 56 };
  const right = { top: 145.5, edge: 378 }, tracker = { left: 62, top: 118, right: 246, bottom: 165.3 };
  const load = { left: 218.8, top: 173, right: 378, bottom: 195.8, h: LOAD_H };
  // as measured, and as src/ui/adventurer.css puts it before its entrance (top 202)
  for (const [top, h] of [[234, TGT_H], [234, 120], [202, TGT_H]]) {
    const tgt = { left: 10, top, right: 380, bottom: top + h };
    // the old call (no controls): the Help chip under the loading chip, into the panel or within a gap of it
    const old = planCorner({ clock, bar: BAR, load, help: HELP_M, menuLeft: 182, right, tracker });
    assert.ok(near(helpBox(old, HELP_M), tgt), 'without the panel in `floors` the Help chip would be within a gap of it');
    if (top === 234) assert.ok(overlap(helpBox(old, HELP_M), tgt), 'as measured on main: on it');
    const p = planCorner({ clock, bar: BAR, load, help: HELP_M, menuLeft: 182, right, tracker, floors: [tgt] });
    if (top === 202) assert.equal(p.loadHidden, true, 'the loading chip waits while the panel is that high');
    else assert.ok(!near(loadBox(p, load), tgt), 'the loading chip keeps one gap from the panel');
    if (!p.helpHidden) assert.ok(!near(helpBox(p, HELP_M), tgt), 'the Help chip keeps one gap from the panel');
    if (top === 234) assert.equal(p.helpHidden, true, 'no room left for the Help chip: it waits');
  }
});

test('.tgt, a phone in landscape (844x390): the Help chip beside the clock keeps off the panel at the top centre', () => {
  // the notched phone of the second test (clock 59..208.7): the whole chip would end at 301.7, 24.7 px into the panel
  const clock = { left: 59, top: 12, right: 208.7, bottom: 56 }, menu = { left: 619, top: 12, right: 663, bottom: 56 };
  const tgt = { left: 277, top: 10, right: 567, bottom: 10 + TGT_H };
  // and its right column: the Run button under the loading chip sends the Help chip to the clock's row
  const right = { top: 145.5, edge: 785 }, load = { left: 625.8, top: 154, right: 785, bottom: 176.8, h: LOAD_H };
  const run = { left: 717, top: 219, right: 769, bottom: 271 };
  const bar = { left: 59, top: 62, right: 266, bottom: 116 };
  const p = planCorner({ clock, bar, load, help: HELP_M, menuLeft: menu.left, right, tracker: null, floors: [run, tgt] });
  assert.equal(Math.round(p.loadTop), 154);
  assert.equal(p.helpIcon, true, 'the word does not fit before the panel: the icon alone');
  assert.ok(!near(helpBox(p, HELP_M), tgt), 'Help keeps one gap from the panel');
  assert.ok(near({ left: clock.right + GAP, top: 14, right: clock.right + GAP + HELP_M.w, bottom: 54 }, tgt), 'the whole chip would not');
  // a wider clock leaves no room for even the icon: it waits
  assert.equal(planCorner({ clock: { ...clock, right: 240 }, bar, load, help: HELP_M, menuLeft: menu.left, right, floors: [run, tgt] }).helpHidden, true);
});

// Desktop (issue #179): the loading chip under the map, right-aligned with it. At 1440x900 it was measured at
// 1264.8,195-1424,217.8 under a place name of one line (1276,172-1424,186.8); a line of the place name is 14.8 px.
const D_LOAD = (W) => ({ left: W - 16 - 159.2, right: W - 16, h: LOAD_H });
const dBox = (p, load) => ({ left: load.left, top: p.loadTop, right: load.right, bottom: p.loadTop + load.h });
const dTgt = (W, h = TGT_H) => ({ left: W - 14 - 290, top: 258, right: W - 14, bottom: 258 + h });

test('desktop 1440x900, a place name of one line: the loading chip under it, clear of the panel and the Help pill', () => {
  const load = D_LOAD(1440), help = { left: 1290, top: 262, right: 1426, bottom: 300 };
  const p = planDesktopLoad({ top: 186.8, load, obstacles: [dTgt(1440), help] });
  assert.equal(Math.round(p.loadTop), 195, 'where it was measured');
  assert.equal(p.loadHidden, undefined);
  assert.ok(!near(dBox(p, load), dTgt(1440)) && !near(dBox(p, load), help));
});

test('desktop, a place name of four or five lines (William N Pennington Student Achievement Center) and .tgt: the chip waits', () => {
  const load = D_LOAD(1440);
  for (const lines of [4, 5]) {
    const top = 172 + 14.8 * lines; // 231.2, 246
    // the old placement (map bottom + 8, no check): 239.2..262 and 254..277, into the panel at 258 or within a gap of it
    assert.ok(near({ left: load.left, top: top + GAP, right: load.right, bottom: top + GAP + load.h }, dTgt(1440)));
    assert.deepEqual(planDesktopLoad({ top, load, obstacles: [dTgt(1440)] }), { loadHidden: true }, lines + ' lines');
    // no person selected: it is drawn under the long name
    assert.equal(planDesktopLoad({ top, load, obstacles: [] }).loadTop, top + GAP);
  }
});

test('desktop 701 to 900 px wide, First Year: the chip keeps clear of the chapter\'s title card, or waits', () => {
  // the card: centred, min(440 px, 100vw - 28 px) wide, top 114 (src/year/screens/screens.css), about 190 px tall
  for (let W = 701; W <= 900; W++) {
    const cw = Math.min(440, W - 28), card = { left: (W - cw) / 2, top: 114, right: (W + cw) / 2, bottom: 304 };
    const load = D_LOAD(W), top = 186.8;
    const p = planDesktopLoad({ top, load, obstacles: [card] });
    if (p.loadHidden) assert.ok(load.left < card.right + GAP, W + ': waits only when it would come within a gap');
    else assert.ok(!near(dBox(p, load), card), W + ': clear of the card');
    if (W <= 790) assert.equal(p.loadHidden, true, W + ': the card covers the chip\'s place');
  }
  // 720x700 named in the review: the old place (195..217.8) is 35.2 px into the card
  const card = { left: 140, top: 114, right: 580, bottom: 304 }, load = D_LOAD(720);
  assert.ok(overlap({ left: load.left, top: 194.8, right: load.right, bottom: 217.6 }, card));
  assert.deepEqual(planDesktopLoad({ top: 186.8, load, obstacles: [card] }), { loadHidden: true });
  // the card gone (its first step taken): the chip is drawn
  assert.equal(Math.round(planDesktopLoad({ top: 186.8, load, obstacles: [] }).loadTop), 195);
});

test('the snowball tally above the snow row (320x568, 360x640 Adventurer): the loading chip waits', () => {
  // src/snow/snow.css: the tally pill (about 26 px) and its card (about 200 px) stack above the snow row, 8 px apart
  for (const [W, carry, menuLeft] of [[320, { left: 187.9, top: 212.6, right: 302, bottom: 238 }, 142], [360, { left: 227.9, top: 220.6, right: 342, bottom: 246 }, 182]]) {
    const clock = { left: 12, top: 12, right: 161.7, bottom: 56 };
    const right = { top: 145.5, edge: W - 12 }, tracker = { left: 62, top: 118, right: W === 320 ? 186 : 226, bottom: 165.3 };
    const load = { left: W - 12 - 159.2, top: 173, right: W - 12, bottom: 195.8, h: LOAD_H };
    const pill = { left: carry.right - 112, top: carry.top - 8 - 26, right: carry.right, bottom: carry.top - 8 };
    const card = { left: carry.right - 244, top: pill.top - 8 - 200, right: carry.right, bottom: pill.top - 8 };
    const without = planCorner({ clock, bar: BAR, load, help: HELP_M, menuLeft, right, tracker, floors: [carry] });
    assert.equal(Math.round(without.loadTop), 173, W + ': before the first hit');
    assert.ok(overlap(loadBox(without, load), pill), W + ': where the pill comes once a throw hits');
    for (const floors of [[carry, pill], [carry, pill, card]]) {
      const p = planCorner({ clock, bar: BAR, load, help: HELP_M, menuLeft, right, tracker, floors });
      assert.equal(p.loadHidden, true, W + ': the loading chip clears the tally');
      if (!p.helpHidden) for (const f of floors) assert.ok(!near(helpBox(p, HELP_M), f));
    }
  }
  // the HUD counts them among the controls, and lays the corner out again when the snow cluster changes size
  const hud = fs.readFileSync(new URL('./hud.js', import.meta.url), 'utf8');
  const floorsSel = hud.match(/const FLOORS = '([^']+)'/)[1].split(/,\s*/);
  assert.ok(floorsSel.includes('.snow-tally-pill') && floorsSel.includes('.snow-tally-card'));
  assert.ok(hud.match(/const WATCH = '([^']+)'/)[1].split(/,\s*/).includes('.snow-throw-wrap'));
});

test('no MMO bar: the loading chip in the left column keeps off the controls (a selected person\'s panel at the top)', () => {
  const clock = { left: 12, top: 12, right: 142, bottom: 56 }, load = { left: 12, top: 64, right: 140, bottom: 87, h: 23 };
  const tgt = { left: 139, top: 10, right: 429, bottom: 110 };
  assert.equal(planCorner({ clock, load, help: HELP, menuLeft: 400 }).loadTop, 64, 'free: under the clock as before');
  const p = planCorner({ clock, load, help: HELP, menuLeft: 400, floors: [tgt] });
  assert.equal(p.loadHidden, true);
  assert.equal(p.loadTop, undefined);
  if (!p.helpHidden) assert.ok(!near(helpBox(p), tgt));
  // and above the year chip
  assert.equal(planCorner({ clock, load, need: 90 }).loadHidden, true);
  assert.equal(planCorner({ clock, load, need: 95 }).loadTop, 64);
});

// The first-visit Help chip (src/ui/help.js) while the HUD keeps it out (is-noroom) on a slow stream.
test('helpCountdown: not seen and not timed while kept out; the full 14 s once there is room', () => {
  let t = 0; const timers = [];
  const clock = { now: () => t, setTimer: (f, ms) => { const x = { f, at: t + ms }; timers.push(x); return x; }, clearTimer: (x) => { const i = timers.indexOf(x); if (i >= 0) timers.splice(i, 1); } };
  const run = (ms) => { t += ms; for (const x of timers.filter((x) => x.at <= t)) { timers.splice(timers.indexOf(x), 1); x.f(); } };
  let seen = 0, ended = 0;
  const c = helpCountdown({ onSeen: () => seen++, onEnd: () => ended++, ...clock });
  c.block(true); run(30000);
  assert.equal(seen, 0); assert.equal(ended, 0); assert.equal(timers.length, 0);
  c.block(false); assert.equal(seen, 1);
  run(10000); c.block(true); run(60000); assert.equal(ended, 0, 'a pause keeps what is left');
  c.block(false); assert.equal(seen, 1, 'seen once'); run(3999); assert.equal(ended, 0); run(1); assert.equal(ended, 1);
  c.block(true); c.block(false); assert.equal(timers.length, 0, 'over: nothing more');
  const d = helpCountdown({ onEnd: () => ended++, ...clock }); d.block(false); d.stop(); run(20000);
  assert.equal(ended, 1); assert.equal(timers.length, 0, 'stop clears its timer');
});

test('the Help chip held out by is-noroom for more than 14 s is not marked seen, then shows for its full 14 s', async () => {
  // a minimal DOM: the chip's element, its classes, MutationObserver and localStorage
  const observers = new Set(), store = new Map();
  const el = () => {
    const cls = new Set(), e = { hidden: false, innerHTML: '', offsetWidth: 1, children: [], attrs: {} };
    const notify = () => { for (const o of observers) if (o.target === e) queueMicrotask(o.cb); };
    e.classList = { add: (...c) => { c.forEach((x) => cls.add(x)); notify(); }, remove: (...c) => { c.forEach((x) => cls.delete(x)); notify(); }, contains: (c) => cls.has(c), toggle: (c, on) => { (on ?? !cls.has(c)) ? cls.add(c) : cls.delete(c); notify(); } };
    Object.defineProperty(e, 'className', { set: (v) => String(v).split(/\s+/).filter(Boolean).forEach((x) => cls.add(x)) });
    e.setAttribute = (k, v) => { e.attrs[k] = v; }; e.append = (...k) => e.children.push(...k); e.addEventListener = () => {};
    return e;
  };
  const saved = { document: globalThis.document, window: globalThis.window, MO: globalThis.MutationObserver };
  globalThis.document = { createElement: el };
  globalThis.window = { localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) } };
  globalThis.MutationObserver = class { constructor(cb) { this.cb = cb; } observe(target) { this.target = target; observers.add(this); } disconnect() { observers.delete(this); } };
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  try {
    const hint = createHelpHint({ isMobile: true }, { ready: () => true });
    hint.el.classList.add('is-noroom'); // the HUD: no room on this phone while the campus streams
    hint.start();
    mock.timers.tick(1800); await Promise.resolve(); await Promise.resolve();
    assert.equal(hint.el.hidden, false, 'it is meant to show');
    mock.timers.tick(20000); await Promise.resolve();
    assert.equal(store.size, 0, 'not marked seen while kept out');
    assert.equal(hint.active, true, 'still waiting for room after 20 s');
    hint.el.classList.remove('is-noroom'); await Promise.resolve(); await Promise.resolve(); // the campus has loaded
    assert.equal([...store.values()].join(), '1', 'seen once drawn');
    mock.timers.tick(13999); await Promise.resolve();
    assert.ok(hint.el.classList.contains('show') && hint.active, 'still on screen at 13.999 s');
    mock.timers.tick(1); mock.timers.tick(400);
    assert.equal(hint.active, false); assert.equal(hint.el.hidden, true, 'gone after its 14 s');
    assert.equal(observers.size, 0, 'its observer is let go');
  } finally {
    mock.timers.reset();
    globalThis.document = saved.document; globalThis.window = saved.window; globalThis.MutationObserver = saved.MO;
  }
});

test('390x844, 320x568 and 844x390 phones: Visitor chip stacks cleanly below clock and MMO bar with zero overlap', () => {
  const visitorBox = (p, clock, visitor) => ({ left: clock.left, top: p.visitorTop, right: clock.left + visitor.w, bottom: p.visitorTop + visitor.h });

  // 390x844 portrait with MMO bar + loading chip + Help chip (exact layout from release 58 Metal still)
  {
    const clock = { left: 12, top: 12, right: 116, bottom: 56 };
    const bar = { left: 12, top: 62, right: 184, bottom: 106 };
    const visitor = { w: 220, h: 42 };
    const right = { top: 148, edge: 378 };
    const load = { left: 208, top: 156, right: 378, bottom: 179, h: LOAD_H };
    const p = planCorner({ clock, bar, visitor, load, help: HELP_M, menuLeft: 210, right });
    const vb = visitorBox(p, clock, visitor);
    assert.equal(p.visitorTop, bar.bottom + GAP, 'Visitor chip sits cleanly below the MMO bar');
    assert.ok(!overlap(vb, clock), 'Visitor chip never overlaps the clock pill');
    assert.ok(!overlap(vb, bar), 'Visitor chip never overlaps the MMO bar');
    assert.ok(!near(vb, loadBox(p, load)), 'loading chip clears the Visitor chip cleanly');
    assert.ok(p.helpTop != null && !near(vb, helpBox(p, HELP_M)), 'Help chip clears the Visitor chip cleanly');
    assert.ok(p.colBottom >= vb.bottom, 'colBottom advances past the Visitor chip');
  }

  // 390x844 portrait WITHOUT MMO bar -> Visitor chip sits right below the clock pill
  {
    const clock = { left: 12, top: 12, right: 116, bottom: 56 };
    const visitor = { w: 220, h: 42 };
    const load = { left: 12, top: 64, right: 182, bottom: 87, h: LOAD_H };
    const p = planCorner({ clock, visitor, load, help: HELP_M, menuLeft: 210, right: { top: 148, edge: 378 } });
    const vb = visitorBox(p, clock, visitor);
    assert.equal(p.visitorTop, clock.bottom + GAP, 'Visitor chip sits below clock when MMO bar is absent');
    assert.ok(!overlap(vb, clock));
    assert.ok(!near(vb, loadBox(p, load)), 'left-column loading chip stacks below Visitor chip');
    assert.ok(p.helpTop != null && !near(vb, helpBox(p, HELP_M)), 'left-column Help chip stacks below Visitor chip');
  }

  // 320x568 narrow phone & 844x390 landscape phone -> Visitor chip never overlaps clock, bar, load, or help
  for (const [W, H] of [[320, 568], [844, 390]]) {
    const clock = { left: 12, top: 12, right: 116, bottom: 56 };
    const bar = { left: 12, top: 62, right: 184, bottom: 106 };
    const visitor = { w: Math.min(228, W - 114 - 36), h: 44 };
    const right = { top: 148, edge: W - 12 };
    const load = { left: W - 12 - 170, top: 156, right: W - 12, bottom: 179, h: LOAD_H };
    const p = planCorner({ clock, bar, visitor, load, help: HELP_M, menuLeft: W - 180, right });
    const vb = visitorBox(p, clock, visitor);
    assert.ok(!overlap(vb, clock), `${W}x${H}: clear of clock`);
    assert.ok(!overlap(vb, bar), `${W}x${H}: clear of bar`);
    if (!p.loadHidden && p.loadTop != null) assert.ok(!near(vb, loadBox(p, load)), `${W}x${H}: clear of load`);
    if (!p.helpHidden && p.helpTop != null) assert.ok(!near(vb, helpBox(p, HELP_M)), `${W}x${H}: clear of help`);
  }
});
