// Campus Guide: the cue bubble's size (pure; no three.js). The bubble is a world-space sprite whose scale is set from
// the camera distance every frame, so that it reads as a fixed on-screen size from the spawn point:
//   desktop (a 1440-wide window): about 170 CSS px wide seen from 12-20 m (150-190 allowed)
//   phone (a 390-wide portrait screen): about 125 CSS px wide seen from 12-20 m (110-140 allowed)
// Close up it stops being screen-sized and is capped in world size (2.2 m at 8 m and nearer), so it never covers the
// view when the player walks up to Sage. Between 8 and 12 m the cap opens smoothly.
// The small "?" bubble (after this browser has talked to Sage) is 40 % of that.

export const BUBBLE_PX = Object.freeze({ desktop: 170, phone: 125 });
export const BUBBLE_ASPECT = 2.2;      // width / height of the full bubble (caption, main line and tail)
export const SMALL_ASPECT = 1.0;       // the "?" bubble is round
export const SMALL_FACTOR = 0.4;
export const MAX_WORLD_W = 2.2;        // metres, when close
export const CAP_NEAR_M = 8;
export const CAP_FAR_M = 12;
export const TAG_CLEAR_PX = 30;        // the name tag (20-22 px tall, src/net/overlay.js) is drawn just above the tag anchor: the bubble sits above it

/** World metres per CSS pixel at distance d for a vertical fov (degrees) and a viewport height (CSS px). */
export function worldPerPx(d, fovDeg, viewH) {
  const h = Math.max(1, Number(viewH) || 1);
  const f = (Math.max(1, Math.min(170, Number(fovDeg) || 60)) * Math.PI) / 180;
  return (2 * Math.max(0.01, d) * Math.tan(f / 2)) / h;
}

/**
 * -> { w, h, lift, px } in world metres (lift: from the name tag's anchor to the bubble's bottom edge) and the
 * resulting on-screen width in CSS px.
 * d: camera distance (m); fovDeg: the camera's vertical fov; viewW/viewH: CSS px; phone: the phone target.
 */
export function bubbleSize({ d, fovDeg = 60, viewW = 1440, viewH = 900, phone = false, small = false } = {}) {
  const dist = Math.max(0.5, Number(d) || 0.5);
  const per = worldPerPx(dist, fovDeg, viewH);
  // a narrow window keeps the same share of its width as the reference screens do
  const ref = phone ? 390 : 1440;
  const shrink = Math.min(1, Math.max(0.7, (Number(viewW) || ref) / ref));
  let px = (phone ? BUBBLE_PX.phone : BUBBLE_PX.desktop) * (phone ? 1 : shrink);
  let w = px * per;
  const t = Math.min(1, Math.max(0, (dist - CAP_NEAR_M) / (CAP_FAR_M - CAP_NEAR_M)));
  const cap = t >= 1 ? Infinity : MAX_WORLD_W / (1 - t * 0.999);
  if (w > cap) { w = cap; px = w / per; }
  const aspect = small ? SMALL_ASPECT : BUBBLE_ASPECT;
  if (small) { w *= SMALL_FACTOR; px = w / per; } // the "?" bubble: 40 % of the full bubble's width, round
  const h = w / aspect;
  const lift = TAG_CLEAR_PX * per;
  return { w, h, lift, px };
}

// Near a screen edge the bubble slides sideways so its text is never cut off (a 390 px phone shows Sage up to 15
// degrees off centre from the spawn points). It slides in sixteenths of its own width, and its tail is drawn the same
// number of sixteenths the other way, so the tail's tip stays on Sage. At most a quarter of the width: further out
// the tail would leave the bubble's straight bottom edge, and Sage herself is leaving the screen by then.
export const EDGE_MARGIN_PX = 8;
export const SHIFT_STEPS = 16;
export const SHIFT_MAX_STEPS = 4;

/**
 * -> the whole number of steps (px / SHIFT_STEPS each; negative = left) to slide a bubble px wide whose tail tip is at
 * screen x `cx`, so that it stays `margin` px inside a viewport viewW wide. `cur` is the current number of steps: it is
 * kept while it still fits and is less than a step and a half more than needed, so a camera resting on a boundary
 * does not repaint the bubble every frame. The small "?" bubble never slides (it is round: no straight edge).
 */
export function bubbleShiftSteps(cur, { cx, px, viewW, margin = EDGE_MARGIN_PX, small = false } = {}) {
  if (small || ![cx, px, viewW].every(Number.isFinite) || !(px > 0) || px + margin * 2 > viewW) return 0;
  const step = px / SHIFT_STEPS;
  const fr = (cx + px / 2 - (viewW - margin)) / step; // steps past the right edge (negative: room left over)
  const fl = (margin - (cx - px / 2)) / step;         // steps past the left edge
  const c = Number.isFinite(cur) ? Math.trunc(cur) : 0;
  const side = fr > 0 ? -1 : fl > 0 ? 1 : Math.sign(c);
  if (!side) return 0;
  const f = side < 0 ? fr : fl;
  const k = Math.sign(c) === side ? Math.min(SHIFT_MAX_STEPS, Math.abs(c)) : 0;
  if (k >= f && k - f < 1.5) return side * k || 0;
  return side * Math.min(SHIFT_MAX_STEPS, Math.ceil(Math.max(0, f) - 1e-9)) || 0;
}

export const HIT_PAD_PX = 6;

// The bubble is drawn to 45 m (bubble.js BUBBLE_MAX_M) but is a press target only to 30 m: it is depth-tested, so a
// building can hide it while its screen rect would still take a press on the ground in front; buildings stand 36 m and
// more from Sage.
export const BUBBLE_PRESS_M = 30;
/** May a press on the bubble count, with the camera d metres from Sage's tag anchor? */
export function pressInRange(d) { return Number.isFinite(d) && d >= 0 && d <= BUBBLE_PRESS_M; }

/**
 * Is the CSS-pixel point (px, py) on a bubble drawn with its centre at (cx, cy) and w x h CSS px? A few pixels of slack
 * all round. (The press itself is already a click or a tap, not a drag: the engine's input only reports a release that
 * moved less than DRAG_PX and was short, src/engine/mouse.js isWorldClick, and the touch layer's own tap.)
 */
export function rectHit(px, py, cx, cy, w, h, pad = HIT_PAD_PX) {
  if (![px, py, cx, cy, w, h].every(Number.isFinite) || !(w > 0) || !(h > 0)) return false;
  return Math.abs(px - cx) <= w / 2 + pad && Math.abs(py - cy) <= h / 2 + pad;
}
