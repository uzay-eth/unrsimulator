// The top of a phone screen is one lane (docs/designs/phone-hud.md, 4). Pure: boxes in, tops out, like planCorner in
// src/ui/calm/corner.js. Boxes are { left, top, right, bottom } in CSS pixels of the viewport.
//
// `fixed` are the persistent things drawn at this moment that keep their places: the clock row, the level bar, the
// quest scrolls and the tracker, the ACTIVE QUEST card, the Snow Golem bar, the food-buff chips, the round map and its
// place name. `busker` is Juno's bar ({ left, right, h }: its sides do not depend on its top): it goes one gap below
// the lowest fixed thing it meets side to side. `transients` are, in the order they are to be read, the level-up
// banner and the toasts ({ id, left, right, h }); each goes one gap below the lowest thing already in the lane that it
// meets side to side (fixed, the busker bar, the transients placed before it). A transient that would then reach past
// the middle of the screen (`limit`, default vh / 2) is not drawn this moment: it waits (`wait`) and takes no room, so
// a toast that has no room under the banner is shown once the banner has gone.
// A transient with `must` is never made to wait (the party invite: it has buttons and a timer that runs out, so hiding
// it would lose the invitation): it is placed below the lane even past the middle.
// Nothing is ever placed on a fixed box: the round map and its place name are fixed boxes too.
// A box may carry `start`, the top its own CSS gives it: it then stays there unless that meets something, and moves
// down only as far as it must (a desktop, where the top centre is mostly empty and today's places are kept).

const meets = (a, b) => a.left < b.right && a.right > b.left; // side to side

/** The top a box spanning [left, right) takes one gap below every box of `boxes` it meets side to side. */
export function below(left, right, boxes, start, gap = 8, h = null) {
  let top = start;
  if (h == null) { for (const b of boxes) if (meets({ left, right }, b) && b.bottom + gap > top) top = b.bottom + gap; return top; }
  // first fit from `start` down: a box h tall keeps one gap from every box it meets side to side
  for (let moved = true; moved;) {
    moved = false;
    for (const b of boxes) if (meets({ left, right }, b) && top < b.bottom + gap && top + h + gap > b.top) { top = b.bottom + gap; moved = true; }
  }
  return top;
}

export function planTopLane({ vw, vh, gap = 8, fixed = [], busker = null, transients = [], limit = vh / 2 }) {
  const out = { tops: {}, wait: [] };
  const lane = fixed.filter(Boolean).map((b) => ({ left: b.left, top: b.top, right: b.right, bottom: b.bottom }));
  if (busker) {
    const top = below(busker.left, busker.right, lane, Math.max(gap, busker.start ?? gap), gap, busker.start != null ? busker.h : null);
    out.buskerTop = top;
    lane.push({ left: busker.left, top, right: busker.right, bottom: top + busker.h });
  }
  for (const t of transients) {
    if (!t) continue;
    const top = below(t.left, t.right, lane, Math.max(gap, t.start ?? gap), gap, t.start != null ? t.h : null);
    if (!t.must && (top + t.h > limit || t.left < 0 || t.right > vw)) { out.wait.push(t.id); continue; }
    out.tops[t.id] = top;
    lane.push({ left: t.left, top, right: t.right, bottom: top + t.h });
  }
  return out;
}

/** What is wrong with a set of drawn boxes ({ id, left, top, right, bottom }): pairs that intersect, boxes that leave
 *  the screen. Empty when the lane is clean. Pure; used by the tests on the measured boxes of the stills. */
export function laneProblems(boxes, { vw, vh } = {}) {
  const out = [];
  const list = boxes.filter(Boolean);
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (vw != null && (a.left < 0 || a.top < 0 || a.right > vw || a.bottom > vh)) out.push(`${a.id} leaves the screen`);
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j];
      if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) out.push(`${a.id} on ${b.id}`);
    }
  }
  return out;
}

/** The drawn boxes after a plan: the fixed ones, the busker bar and every placed (not waiting) transient. */
export function laneBoxes({ fixed = [], busker = null, transients = [] }, plan) {
  const out = fixed.filter(Boolean).map((b, i) => ({ id: b.id || `fixed${i}`, left: b.left, top: b.top, right: b.right, bottom: b.bottom }));
  if (busker && plan.buskerTop != null) out.push({ id: 'busker', left: busker.left, right: busker.right, top: plan.buskerTop, bottom: plan.buskerTop + busker.h });
  for (const t of transients) if (t && plan.tops[t.id] != null) out.push({ id: t.id, left: t.left, right: t.right, top: plan.tops[t.id], bottom: plan.tops[t.id] + t.h });
  return out;
}
