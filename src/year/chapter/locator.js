// The pure parts of the next-place marker (marker.js): where the place is on screen, whether a point is under a piece
// of the interface, and where the edge arrow goes. No DOM and no three.js here, so the rules can be tested with boxes
// measured in the game (src/year/chapter/locator.test.mjs, issue #120).

// Full-screen or oversized touch input layers that draw nothing (src/ui/touch.js): drag-to-look covers the whole screen,
// the joystick's zone is wider than its ring and the buttons' box is wider than its buttons. Never an obstruction: the
// hit test looks through them to what is drawn underneath (the stick's base, the buttons). Any other element that draws
// nothing at the point (no background, border, shadow, text or picture) is looked through as well (`paints`).
export const CLEAR_LAYER_CLASSES = ['touch', 'touch-look', 'joy-zone', 'touch-btns'];
export const CLEAR_LAYERS = CLEAR_LAYER_CLASSES.map((c) => '.' + c).join(', ');

// What the edge arrow must not sit on: the controls and the pills drawn over the game while a chapter is played,
// measured at 390x844, 375x667 and 1440x900 (docs/wave2/ui/locator/README.md). Their boxes are read twice a second
// (and again when the screen's size changes).
// Some of them take no taps (pointer-events: none: the list hint under the chapter chip, the place name under the map,
// the place caption, the snowball count, the loading note), so a hit test cannot see them: the boxes are the only way
// the locator and the arrow know they are there.
export const KEEP_CLEAR = [
  // touch controls (the stick's visible base, the buttons) and the calm HUD (clock, Menu, map and its place name)
  '.joy-base', '.touch-btn', '.calm-clock', '.calm-menu-btn', '.minimap', '.calm-place',
  // the chapter's month and chip and its list hint, the chat pill, the MMO bar, scroll and tracker, the snowball Throw and count
  '.yr-month', '.yr-chip', '.yr-chip-hint', '.chat-bar', '.mmo-bottom', '.mmo-scroll', '.mmo-track', '.snow-throw-btn', '.snow-carry-row',
  // display-only notes and captions (the keys hint and the caption stay in the page after they fade: marker.js leaves
  // out whatever is not visible at the moment)
  '.hud-caption.show', '.hud-hint', '.real-loading-status', '.calm-fact', '.talk-hint-text', '.xp-pop',
  // panels that can cover a large part of the screen while the game goes on (the chapter's list and title card, the
  // open chat, the Menu's list): as boxes they cost no hit test, however many spots they cover
  '.yr-list', '.yr-title-card', '.chat-panel', '.hud-tools',
].join(', ');

export const EDGE_MARGIN = 30; // the arrow's centre stays this far inside the screen's edge
export const EDGE_STEP = 18; // the arrow moves in steps of this many px, inward or sideways
export const EDGE_MAX = 216; // never more than this far toward the centre (the phone's top HUD is ~196 px deep)
export const EDGE_SLIDE = 108; // nor more than this far sideways (across the bearing)
export const EDGE_HITS = 4; // hit tests per placement at most (what main's inward search could make)
export const ARROW_R = 17; // half of the arrow's 34 px box

/** Does an element draw something where it is hit? From its computed style (alpha of the background and of the top
 *  border, a background image, a box shadow), whether it has its own text, and its tag (svg, img, canvas). */
export function paints({ background = 'transparent', backgroundImage = 'none', border = 0, borderColor = 'transparent', shadow = 'none',
  text = false, tag = '' } = {}) {
  if (text || /^(svg|path|img|canvas|video|use|circle|rect|polygon|g)$/i.test(tag)) return true;
  if (alpha(background) > 0.02 || (backgroundImage && backgroundImage !== 'none')) return true;
  if (border > 0 && alpha(borderColor) > 0.02) return true;
  return !!shadow && shadow !== 'none';
}
function alpha(c) {
  if (!c || c === 'transparent') return 0;
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (!m) return 1;
  const v = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  return v.length > 3 ? v[3] : 1;
}

/** Is the screen point under a piece of our interface? `stack` is the hit list at that point, top first, each entry
 *  one of 'clear' (a clear input layer or an element that draws nothing: look through it), 'ui' (a control or a pill:
 *  covered) or 'stop' (the 3D canvas, a building label or anything outside the interface: what is there is the
 *  world). `boxes` are the boxes ({left, top, right, bottom}) of KEEP_CLEAR, which also holds what a hit test cannot see. */
export function coveredBy(stack, boxes, x, y) {
  if (boxes && boxes.some((b) => boxHits(b, x, y, 0))) return true;
  for (const k of stack || []) {
    if (k === 'clear') continue;
    return k === 'ui';
  }
  return false;
}

/** Does a box ({left, top, right, bottom}) share area with the square of half-size `r` around (x, y)? With r = 0: is
 *  the point inside it (edges included). */
export function boxHits(b, x, y, r = 0) {
  return r > 0 ? x + r > b.left && x - r < b.right && y + r > b.top && y - r < b.bottom
    : x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
}

/** Where a camera-space point (x, y, z; in front is -z) is on screen: normalized -1..1, y down. `e` is the projection
 *  matrix's elements (column-major, as three.js keeps them). A point exactly sideways or behind (z >= 0) has no
 *  projection (w <= 0): it counts as behind, and its direction is x and z scaled like the projection, never divided by
 *  w, so it is always finite; behind points down, the way to turn back, and a tall roof never points forward. */
export function screenDirection(x, y, z, e) {
  const behind = !(z < -1e-6);
  if (behind) return { sx: x * e[0], sy: Math.max(0, z) * e[5], behind };
  const w = e[3] * x + e[7] * y + e[11] * z + e[15];
  return { sx: (e[0] * x + e[4] * y + e[8] * z + e[12]) / w, sy: -(e[1] * x + e[5] * y + e[9] * z + e[13]) / w, behind };
}

/** The edge point for the arrow before any control is avoided: the ray from the screen's centre toward the place,
 *  stopped at the screen's edge inset by `margin`. Returns { x, y, ux, uy, angle } in CSS px with (ux, uy) the unit
 *  bearing; always finite (a bad input points up, the way the player faces; behind and straight back points down). */
export function edgePoint(sx, sy, behind, W, H, margin = EDGE_MARGIN) {
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) { sx = 0; sy = behind ? 1 : -1; }
  if (behind) {
    const l = Math.hypot(sx, sy);
    if (l < 1e-9) { sx = 0; sy = 1; } else { sx /= l; sy /= l; }
  }
  if (Math.hypot(sx * W, sy * H) < 2) { sx = 0; sy = -1; } // dead ahead under a pill: point up
  const ax = sx * (W / 2), ay = sy * (H / 2), len = Math.hypot(ax, ay);
  const ux = ax / len, uy = ay / len;
  const hw = Math.max(0, W / 2 - margin), hh = Math.max(0, H / 2 - margin);
  const s = Math.min(Math.abs(ux) > 1e-9 ? hw / Math.abs(ux) : Infinity, Math.abs(uy) > 1e-9 ? hh / Math.abs(uy) : Infinity);
  return { x: W / 2 + ux * s, y: H / 2 + uy * s, ux, uy, angle: Math.atan2(uy, ux) };
}

// The spots tried, nearest to the edge point first: (inset, shift) in px, inset back along the bearing toward the
// screen's centre and shift sideways, at a right angle to the bearing (along the edge where the bearing meets the edge
// squarely; on a slanted bearing a sideways step also moves the arrow a little inward or outward). An inward step costs
// as much as a sideways step, and on a tie the spot nearer the edge wins.
function spots(step, max, slide) {
  const out = [];
  for (let inset = 0; inset <= max; inset += step) for (let shift = -slide; shift <= slide; shift += step) out.push({ inset, shift });
  return out.sort((a, b) => a.inset + Math.abs(a.shift) - (b.inset + Math.abs(b.shift)) || a.inset - b.inset || Math.abs(a.shift) - Math.abs(b.shift) || a.shift - b.shift);
}
const SPOTS = spots(EDGE_STEP, EDGE_MAX, EDGE_SLIDE);

/** Where the arrow goes so that it is clear of the interface: from the edge point (x, y) with bearing (ux, uy), the
 *  nearest spot (sideways, or inward toward the centre) where the arrow's box (`r` around its centre) meets none of
 *  `boxes` (KEEP_CLEAR, what is shown now; checking them costs no hit test), and where `hit(x, y)`, the hit test at its
 *  centre, finds no other piece of the interface. Spots outside the screen's inset rectangle are skipped.
 *  The first spot clear of the boxes gets the first hit test. If something that is in no list is there, the rest of
 *  the `maxHits` hit tests go inward from that spot in steps of two EDGE_STEPs (36 px, as main stepped), skipping
 *  spots in a box or off the screen and never more than `max` inward: an unlisted pill at the edge is cleared in two
 *  hit tests, and a hit test (it reads the page's layout) is never made more than `maxHits` times, however many of the
 *  169 spots something covers. When nothing is clear, or the hit tests are used up, the arrow stays at the edge point.
 *  Returns { x, y, inset, shift, hits }. */
export function placeArrow(x, y, ux, uy, hit, boxes = [], { W = Infinity, H = Infinity, margin = EDGE_MARGIN, r = ARROW_R,
  list = SPOTS, maxHits = EDGE_HITS, max = EDGE_MAX, step = 2 * EDGE_STEP } = {}) {
  const at = (inset, shift) => {
    const cx = x - ux * inset - uy * shift, cy = y - uy * inset + ux * shift;
    if (cx < margin - 0.5 || cy < margin - 0.5 || cx > W - margin + 0.5 || cy > H - margin + 0.5) return null;
    return boxes.some((b) => boxHits(b, cx, cy, r)) ? null : { cx, cy };
  };
  let hits = 0;
  const first = list.find(({ inset, shift }) => at(inset, shift));
  if (!first || maxHits < 1) return { x, y, inset: 0, shift: 0, hits };
  for (let inset = first.inset; inset <= max && hits < maxHits; inset += step) {
    const p = at(inset, first.shift);
    if (!p) continue;
    hits++;
    if (!hit(p.cx, p.cy)) return { x: p.cx, y: p.cy, inset, shift: first.shift, hits };
  }
  return { x, y, inset: 0, shift: 0, hits };
}

/** A point kept inside the screen's inset rectangle (the arrow's centre while an earlier placement is reused and the
 *  edge point has moved on a few pixels). */
export function clampSpot(x, y, W, H, margin = EDGE_MARGIN) {
  const c = (v, max) => (max >= 2 * margin ? Math.min(max - margin, Math.max(margin, v)) : max / 2);
  return { x: c(x, W), y: c(y, H) };
}

/** Is an element of KEEP_CLEAR left out because nothing of it is seen? `chain` is its computed style and its
 *  ancestors' (nearest first, { display, visibility, opacity }): for browsers without Element.checkVisibility. */
export function unseen(chain) {
  for (const cs of chain || []) {
    if (!cs) continue;
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || Number(cs.opacity) === 0) return true;
  }
  return false;
}

/** The arrow's CSS transform for a centre and an angle; never NaN. */
export function arrowTransform(x, y, angle) {
  const f = (n, d) => (Number.isFinite(n) ? n : 0).toFixed(d);
  return `translate(${f(x, 1)}px, ${f(y, 1)}px) rotate(${f(angle, 3)}rad)`;
}
