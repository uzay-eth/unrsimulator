// node --test src/ui/calm/calm.test.mjs : facts are sourced and match docs/calm-ui/FACTS.md; the tour maths holds.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FACTS } from './facts.js';
import { TOUR, tourStops, tourAt, tourPose } from './tour.js';

const doc = fs.readFileSync(new URL('../../../docs/calm-ui/FACTS.md', import.meta.url), 'utf8');
const rows = new Map(doc.split('\n').filter((l) => /^\| [a-z]+ \|/.test(l) && !/^\| id \|/.test(l)).map((l) => { const c = l.split('|').map((x) => x.trim()); return [c[1], { place: c[2], text: c[3], url: c[4] }]; }));
const world = JSON.parse(fs.readFileSync(new URL('../../../public/data/world.json', import.meta.url), 'utf8'));

test('at least eight places, each with one sentence and an https source', () => {
  assert.ok(FACTS.length >= 8, 'at least eight places');
  const ids = new Set();
  for (const f of FACTS) {
    assert.ok(!ids.has(f.id), 'unique id ' + f.id); ids.add(f.id);
    assert.match(f.url, /^https:\/\/[^\s]+$/, f.id + ' has a source URL');
    assert.ok(f.text.length > 20 && f.text.length <= 110, f.id + ' sentence length ' + f.text.length);
    const plain = f.text.replace(/\b(?:[A-Z]\.){2,}/g, 'X'); // initials (W.M.) are not sentence ends
    assert.equal((plain.match(/[.?!](\s|$)/g) || []).length, 1, f.id + ' is one sentence');
    assert.match(f.text, /\.$/, f.id + ' ends with a full stop');
    assert.doesNotMatch(f.text, /!|prize|reward|win|money/i, f.id + ' plain wording');
  }
});

test('facts.js and docs/calm-ui/FACTS.md agree row by row', () => {
  assert.equal(rows.size, FACTS.length, 'same number of rows');
  for (const f of FACTS) {
    const r = rows.get(f.id);
    assert.ok(r, 'FACTS.md has ' + f.id);
    assert.equal(r.place, f.place, f.id + ' place');
    assert.equal(r.text, f.text, f.id + ' sentence');
    assert.equal(r.url, f.url, f.id + ' url');
  }
});

test('every fact place exists in the world data', () => {
  const stops = tourStops(FACTS, world.places);
  assert.equal(stops.length, FACTS.length, 'missing: ' + FACTS.filter((f) => !stops.some((s) => s.id === f.id)).map((f) => f.id).join(', '));
  assert.equal(stops[0].id, 'quad', 'the low tier still is the Quad, where everyone starts');
});

test('tour: stops cycle, the dimmer only shows at the joins, never on the very first frames', () => {
  assert.deepEqual(tourAt(0, 5), { i: -1, local: 0, dim: 0 });
  assert.equal(tourAt(3, 0).dim, 0);
  assert.equal(tourAt(3, TOUR.dwell / 2).dim, 0);
  assert.equal(tourAt(3, TOUR.dwell / 2).i, 0);
  assert.ok(tourAt(3, TOUR.dwell - 0.01).dim > 0.95);
  assert.ok(tourAt(3, TOUR.dwell + 0.01).dim > 0.95);
  assert.equal(tourAt(3, TOUR.dwell + 0.01).i, 1);
  assert.equal(tourAt(3, TOUR.dwell * 3 + 1).i, 0);
});

test('tour: the camera is high above the place, looks at it, never under the ground; still = no motion', () => {
  const s = { x: 100, z: 200, yaw: 0.5 };
  const flat = () => 1370;
  const a = tourPose(s, 0, flat), b = tourPose(s, 10, flat), c = tourPose(s, 10, flat, { still: true });
  assert.deepEqual(a.look, [100, 1370 + TOUR.lookUp, 200]);
  assert.ok(a.pos[1] - 1370 >= 80, 'high');
  assert.ok(Math.abs(Math.hypot(a.pos[0] - 100, a.pos[2] - 200) - TOUR.radius) < 1e-6);
  assert.notDeepEqual(a.pos, b.pos, 'moves');
  assert.deepEqual(a.pos, c.pos, 'still holds the first view');
  const hill = (x) => (x > 150 ? 1600 : 1370);
  const d = tourPose(s, 0, hill);
  assert.ok(d.pos[1] >= hill(d.pos[0]) + 25, 'clears a hill under the camera');
  const n = tourPose(s, 0, flat, { narrow: true });
  assert.ok(Math.hypot(n.pos[0] - 100, n.pos[2] - 200) > TOUR.radius, 'phones pull back');
});

// ---- the start panel's links press the title's own buttons (start.js, title-links.js; the buttons are in title.js)
import { TITLE_PLAY, TITLE_HELP, TITLE_ABOUT } from './title-links.js';
test('start panel: "About this project" presses the About button, not the help button that shares its class', () => {
  const src = fs.readFileSync(new URL('../title.js', import.meta.url), 'utf8');
  // every button the title builds, in the order they go into the page's footer links (help first, then About)
  const btn = (name) => { const m = src.match(new RegExp(`const ${name} = h\\('button', '([^']+)'`)); assert.ok(m, name + ' found in title.js'); return m[1].split(/\s+/); };
  const order = src.match(/links\.append\(([^)]+)\)/)[1].split(',').map((s) => s.trim());
  const buttons = { play: btn('play'), helpBtn: btn('helpBtn'), aboutBtn: btn('aboutBtn') };
  // a small matcher for the selector forms used here: `.a`, `.a.b`, `.a:not(.b)`
  const matches = (sel, cls) => {
    const [pos, neg] = sel.split(':not(');
    const want = pos.split('.').filter(Boolean), not = neg ? neg.replace(')', '').split('.').filter(Boolean) : [];
    return want.every((c) => cls.includes(c)) && !not.some((c) => cls.includes(c));
  };
  const first = (sel) => [...order, 'play'].find((n) => matches(sel, buttons[n] || buttons.play));
  assert.deepEqual(order, ['helpBtn', 'aboutBtn'], 'the help button comes first in the page');
  assert.equal(first('.title-about'), 'helpBtn', 'the old selector found the help button first (the defect)');
  assert.equal(first(TITLE_ABOUT), 'aboutBtn');
  assert.equal(first(TITLE_HELP), 'helpBtn');
  assert.ok(matches(TITLE_PLAY, buttons.play));
  assert.ok(!matches(TITLE_ABOUT, buttons.helpBtn) && !matches(TITLE_HELP, buttons.aboutBtn));
});

// ---- phones: the top corners (corner.js; hud.js measures). Boxes measured on a 375x667 phone in play (main dff2aeae,
// September, docs/fix/B/phone-corner): clock, MMO bar, Menu button, the round map with its place name, the year card.
import { planCorner } from './corner.js';
const CLOCK = { left: 12, top: 12, right: 178, bottom: 56 };
const BAR = { left: 12, top: 62, right: 219, bottom: 116 };
const MENU = { left: 197, top: 12, right: 241, bottom: 56 };
const RIGHT = { top: 145, edge: 363 }; // under the map and its place name
const HELP = { w: 86, h: 40, iconW: 40 };
const LOAD_RIGHT = { left: 193, top: 64, right: 363, bottom: 87, h: 23 };
const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const helpBox = (p) => ({ left: p.helpLeft ?? 12, top: p.helpTop, right: (p.helpLeft ?? 12) + (p.helpIcon ? HELP.iconW : HELP.w), bottom: p.helpTop + HELP.h });

test('corner, MMO bar under the clock: the Help and loading chips go under the map, never on the bar or the map', () => {
  const p = planCorner({ clock: CLOCK, bar: BAR, load: LOAD_RIGHT, help: HELP, need: 287, menuLeft: MENU.left, right: RIGHT }); // need: the September chip
  assert.equal(p.loadTop, RIGHT.top + 8);
  assert.equal(p.helpTop, RIGHT.top + 8 + LOAD_RIGHT.h + 8);
  assert.equal(p.helpLeft, RIGHT.edge - HELP.w, 'right-aligned under the map');
  const load = { left: LOAD_RIGHT.left, top: p.loadTop, right: LOAD_RIGHT.right, bottom: p.loadTop + LOAD_RIGHT.h };
  for (const [name, b] of [['bar', BAR], ['menu', MENU], ['clock', CLOCK], ['map', { left: 251, top: 12, right: 363, bottom: RIGHT.top }]]) {
    assert.ok(!overlap(helpBox(p), b), 'help clear of the ' + name);
    assert.ok(!overlap(load, b), 'loading chip clear of the ' + name);
  }
  assert.ok(!overlap(helpBox(p), load), 'help clear of the loading chip');
  assert.equal(p.colBottom, BAR.bottom, 'the year box still starts under the bar');
});

test('corner, MMO bar: with no room above the year chip the Help chip waits (Help is in the Menu)', () => {
  // the September title card starts at 192 px: no room under the map while it shows
  const p = planCorner({ clock: CLOCK, bar: BAR, load: LOAD_RIGHT, help: HELP, need: 192, menuLeft: MENU.left, right: RIGHT });
  assert.equal(p.helpHidden, true);
  assert.equal(p.helpTop, undefined);
  assert.equal(p.loadTop, RIGHT.top + 8, 'the loading chip still goes under the map');
  // a little more room, no loading chip: it shows
  const q = planCorner({ clock: CLOCK, bar: BAR, help: HELP, need: 210, menuLeft: MENU.left, right: RIGHT });
  assert.equal(q.helpTop, RIGHT.top + 8); assert.ok(!q.helpHidden);
});

test('corner, no MMO bar: the old column under the clock is unchanged', () => {
  assert.equal(planCorner({ clock: CLOCK, help: HELP, right: RIGHT }).helpTop, CLOCK.bottom + 8);
  const inCol = planCorner({ clock: CLOCK, load: { left: 12, top: 64, right: 140, bottom: 87, h: 23 }, help: HELP, right: RIGHT });
  assert.equal(inCol.loadTop, CLOCK.bottom + 8);
  assert.equal(inCol.helpTop, CLOCK.bottom + 8 + 23 + 8);
  assert.equal(inCol.helpLeft, undefined);
});

test('corner, no MMO bar, no room in the column: beside the clock but never on the Menu button', () => {
  const wide = planCorner({ clock: { ...CLOCK, right: 142 }, help: HELP, need: 100, menuLeft: 400 });
  assert.equal(wide.helpLeft, 150); assert.ok(!wide.helpIcon);
  const icon = planCorner({ clock: { ...CLOCK, right: 142 }, help: HELP, need: 100, menuLeft: 200 });
  assert.equal(icon.helpIcon, true, 'the word does not fit before the Menu button');
  assert.ok(!overlap(helpBox(icon), { ...MENU, left: 200, right: 244 }));
  assert.equal(icon.helpTop, CLOCK.top + (CLOCK.bottom - CLOCK.top - HELP.h) / 2, 'centred on the clock');
  // the case seen before release 14 at 375x667 (clock right edge 178, Menu at 197): not even the icon fits
  const tight = planCorner({ clock: CLOCK, help: HELP, need: 100, menuLeft: MENU.left });
  assert.equal(tight.helpHidden, true);
  assert.equal(tight.helpTop, undefined);
});

test('corner, MMO bar, 360x640: a loading chip wider than the gap right of the clock is still the right-aligned one', () => {
  // review of #161: at 360 px the right-aligned chip (170 px) starts at 178, left of the clock's right edge (186)
  const clock = { left: 12, top: 12, right: 186, bottom: 56 };
  const load = { left: 178, top: 64, right: 348, bottom: 87, h: 23 };
  const right = { top: 146, edge: 348 };
  const p = planCorner({ clock, bar: BAR, load, help: HELP, menuLeft: 182, right });
  assert.equal(p.loadTop, right.top + 8);
  assert.equal(p.helpTop, p.loadTop + load.h + 8);
  assert.equal(p.colBottom, BAR.bottom);
});

// The quest tracker beside the scrolls, measured in the running game (main 86e56335 + this branch, public settings):
// 360x640 [62,118,226,165], 375x667 [62,118,241,165], 390x844 [62,118,246,165]; 320x568 [62,118,186,165.3] measured
// on main a9fc98c5 (docs/wave2/ui/corner/). Its height is one tracked quest (one line) here; two lines are swept too.
const TRACKER = { 320: 186, 360: 226, 375: 241, 390: 246 };
test('corner, MMO bar: phones 320 to 390 wide, clocks, place lines, loading, year chip, tracker: nothing overlaps', () => {
  for (const W of [320, 360, 375, 390]) for (const clockW of [166, 174]) for (const lines of [0, 1, 2]) for (const loading of [false, true])
    for (const need of [Infinity, 287, 192]) for (const trackerH of [0, 47, 64]) {
      const tag = `${W} px, clock ${clockW}, ${lines} place lines, loading ${loading}, year chip at ${need}, tracker ${trackerH} px`;
      const clock = { left: 12, top: 12, right: 12 + clockW, bottom: 56 };
      const map = { left: W - 124, top: 12, right: W - 12, bottom: 124 };
      const place = lines ? { left: W - 124, top: 132, right: W - 12, bottom: 132 + 14 * lines } : null;
      const menu = { left: W - 124 - 10 - 44, top: 12, right: W - 124 - 10, bottom: 56 };
      const load = loading ? { left: W - 12 - 170, top: 64, right: W - 12, bottom: 87, h: 23 } : null;
      const tracker = trackerH ? { left: 62, top: 118, right: TRACKER[W], bottom: 118 + trackerH } : null;
      const right = { top: place ? place.bottom : map.bottom, edge: W - 12 };
      const p = planCorner({ clock, bar: BAR, load, help: HELP, need, menuLeft: menu.left, right, tracker });
      const fixed = { clock, bar: BAR, map, menu, ...(place ? { place } : {}), ...(tracker ? { tracker } : {}) };
      let loadBox = null;
      if (load && p.loadHidden) assert.equal(p.loadTop, undefined, tag);
      else if (load) {
        assert.ok(p.loadTop >= right.top + 8, tag + ': loading chip under the map and place name');
        loadBox = { left: load.left, top: p.loadTop, right: load.right, bottom: p.loadTop + load.h };
        for (const [n, b] of Object.entries(fixed)) assert.ok(!overlap(loadBox, b), `${tag}: loading chip on the ${n}`);
        assert.ok(loadBox.left >= 0 && loadBox.right <= W, tag + ': loading chip on screen');
        assert.ok(loadBox.bottom + 8 <= need, tag + ': loading chip clear of the year chip');
      }
      if (p.helpHidden) { assert.equal(p.helpTop, undefined, tag); continue; }
      const hb = helpBox(p);
      for (const [n, b] of Object.entries(fixed)) assert.ok(!overlap(hb, b), `${tag}: Help chip on the ${n}`);
      if (loadBox) assert.ok(!overlap(hb, loadBox), tag + ': Help chip on the loading chip');
      assert.ok(hb.left >= 0 && hb.right <= W, tag + ': Help chip on screen');
      assert.ok(hb.bottom + 8 <= need, tag + ': Help chip clear of the year chip');
    }
});

test('corner, MMO bar, 390x844 with the quest tracker (measured): the loading chip goes under the tracker, Help under it', () => {
  // Regression replay of #161: tracker 62,118 to 246,165 and loading chip 219,154 to 378,177 overlapped
  const clock = { left: 12, top: 12, right: 178, bottom: 56 };
  const tracker = { left: 62, top: 118, right: 246, bottom: 165 };
  const load = { left: 208, top: 154, right: 378, bottom: 177, h: 23 };
  const right = { top: 146, edge: 378 }; // map 266,12 to 378,124; place name 266,132 to 378,146
  const p = planCorner({ clock, bar: BAR, load, help: HELP, menuLeft: 212, right, tracker });
  assert.equal(p.loadTop, tracker.bottom + 8); // 173: measured in the game on this branch, 208,173 to 378,196
  assert.equal(p.helpTop, p.loadTop + load.h + 8); // 204: measured 289,204 to 378,244
  assert.ok(!overlap({ left: load.left, top: p.loadTop, right: load.right, bottom: p.loadTop + load.h }, tracker));
  // no tracker (no quest tracked): the old place under the map
  assert.equal(planCorner({ clock, bar: BAR, load, help: HELP, menuLeft: 212, right }).loadTop, right.top + 8);
  // September's title card at 192 px: the pushed-down loading chip would reach it (measured 4 px into it): not drawn now
  const sept = planCorner({ clock, bar: BAR, load, help: HELP, need: 192, menuLeft: 212, right, tracker });
  assert.equal(sept.loadHidden, true); assert.equal(sept.loadTop, undefined); assert.equal(sept.helpHidden, true);
});
