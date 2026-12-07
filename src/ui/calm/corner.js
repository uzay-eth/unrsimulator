// Phones: where the small items of the top corners go (src/ui/calm/hud.js layoutCorner measures, this decides). Pure.
// Boxes are { left, top, right, bottom } in CSS pixels; `load` and `help` also carry { h } and `help` { w, iconW }.
//
// Left column, under the clock: the MMO bar when it is there (src/mmo puts it under the clock, with its quest scrolls
// under it), else the loading chip while the campus streams and the first-visit Help chip.
// Right column, under the round map and its place name (`right.top`, right edge `right.edge`): where the loading chip
// and the Help chip go when the MMO bar holds the left column (src/mmo/mmo.css moves the loading chip to the right).
// Neither column may reach the year chip and its bars (`need`, the top of the first of them). A Help chip with no room
// in its column goes beside the clock, but never onto the Menu button (`menuLeft`): as the full chip, else as its icon
// alone. With no room anywhere it is not shown (Help is always in the Menu).
// The MMO quest tracker (`tracker`, src/mmo, beside the quest scrolls) may reach into the right column on narrow phones:
// a chip of the right column whose width meets the tracker's goes under the tracker instead, one gap apart. The
// loading chip there also stays above the year chip and the chapter's title card; where it cannot, it is not drawn
// until there is room (the card is read first; the campus keeps loading either way).
// `floors` are the boxes of the controls drawn at this moment (the touch buttons and the stick, the snow row and its
// buttons, the quick bar, the chat, the Talk prompt, a selected person's panel): a chip never touches one, nor comes
// within one gap of it. On a short screen (a phone in landscape, 320x568) the right column ends at the snow row or the
// Run button: the loading chip then waits, and the Help chip takes the clock's row where that is free (issue #164).
// Without the MMO bar the loading chip's place in the left column is held to the same rule: where it would touch a
// control or reach the year chip, it waits too.
/** Does a box [left, right) x [top, top + h) keep one gap from every box of `boxes`? Pure. */
export function clearOf(left, top, right, h, boxes, gap = 8) {
  return !boxes.some((f) => left < f.right + gap && right > f.left - gap && top < f.bottom + gap && top + h > f.top - gap);
}
export function planCorner({ gap = 8, clock, bar = null, visitor = null, load = null, help = null, need = Infinity, menuLeft = Infinity, right = null, tracker = null, floors = [] }) {
  const out = { colBottom: 0 };
  let y = clock.bottom + gap;
  let ry = right ? right.top + gap : Infinity;
  // the top a right-column chip spanning [left, right) and h tall may take at or below `top`, clear of one left-column box
  const clearOfBox = (top, left, rightX, h, box) => {
    if (!box || left >= box.right + gap || rightX <= box.left - gap) return top;
    if (top >= box.bottom + gap || top + h + gap <= box.top) return top;
    return box.bottom + gap;
  };
  if (bar && bar.left < clock.right && bar.bottom + gap > y) y = bar.bottom + gap;
  let visBox = null;
  if (visitor && visitor.h > 0) {
    out.visitorTop = y;
    const vw = Number.isFinite(visitor.w) ? visitor.w : Math.max(0, (visitor.right ?? clock.left) - (visitor.left ?? clock.left));
    visBox = { left: clock.left, top: y, right: clock.left + vw, bottom: y + visitor.h };
    y += visitor.h + gap;
  }
  const clearOfTracker = (top, left, rightX, h) => clearOfBox(clearOfBox(top, left, rightX, h, tracker), left, rightX, h, visBox);
  // a chip at [left, right) x [top, top + h) keeps one gap from every control (and the Visitor chip when present)
  const obstacles = visBox ? [...floors, visBox] : floors;
  const free = (left, top, rightX, h) => clearOf(left, top, rightX, h, obstacles, gap);
  let loadAt = null; // the loading chip's box once placed (the Help chip beside the clock keeps clear of it too)
  if (load) {
    // with the MMO bar the loading chip is always the right-aligned one (src/mmo/mmo.css), however wide it is: on a
    // phone 360 px wide or less its left edge passes the clock's right edge, so its position cannot tell the column
    if (!bar && load.left < clock.right) { // in the left column, clear of the controls and the year chip, else not this moment
      if (y + load.h + gap <= need && free(load.left, y, load.right, load.h)) { out.loadTop = y; loadAt = { left: load.left, top: y, right: load.right, bottom: y + load.h }; y += load.h + gap; }
      else out.loadHidden = true;
    }
    else if (right) { // moved to the right: under the map (and the tracker), above the year chip and the controls, else not this moment
      const top = clearOfTracker(ry, load.left, load.right, load.h);
      if (top + load.h + gap <= need && free(load.left, top, load.right, load.h)) { out.loadTop = top; loadAt = { left: load.left, top, right: load.right, bottom: top + load.h }; ry = top + load.h + gap; }
      else out.loadHidden = true;
    }
  }
  if (help) {
    // beside the clock, in its row: the whole chip, else its icon; never on the Menu button, a control or the loading chip
    const beside = () => {
      const left = clock.right + gap, top = clock.top + (clock.bottom - clock.top - help.h) / 2;
      if (top + help.h + gap > need) return false;
      for (const w of [help.w, help.iconW]) {
        const hitsLoad = loadAt && left < loadAt.right + gap && left + w > loadAt.left - gap && top < loadAt.bottom + gap && top + help.h > loadAt.top - gap;
        if (left + w + gap <= menuLeft && free(left, top, left + w, help.h) && !hitsLoad) {
          out.helpTop = top; out.helpLeft = left; if (w !== help.w) out.helpIcon = true;
          return true;
        }
      }
      return false;
    };
    if (bar) {
      if (right) ry = clearOfTracker(ry, right.edge - help.w, right.edge, help.h);
      if (right && ry + help.h + gap <= need && free(right.edge - help.w, ry, right.edge, help.h)) { out.helpTop = ry; out.helpLeft = right.edge - help.w; }
      else if (!beside()) out.helpHidden = true;
    } else if (y + help.h + 2 * gap <= need && free(clock.left, y, clock.left + help.w, help.h)) { out.helpTop = y; y += help.h + gap; }
    else if (!beside()) out.helpHidden = true;
  }
  out.colBottom = y - gap;
  return out;
}

// Desktop (issue #179): the loading chip sits under the round map and its place name, right-aligned with the map, one
// gap below `top` (the bottom of the map, the place name, or the Menu button without a map). `load` is its box as drawn
// ({ left, right, h }: its left and right do not depend on its top). `obstacles` are the boxes drawn at this moment
// that it must keep one gap from: the controls (as on phones), a selected person's panel, the chapter's title card,
// the key list and the "Press H for help" pill. Where it would come within a gap of one, it is not drawn until there
// is room (the campus keeps loading either way). Pure.
export function planDesktopLoad({ gap = 8, top, load, obstacles = [] }) {
  const t = top + gap;
  return clearOf(load.left, t, load.right, load.h, obstacles, gap) ? { loadTop: t } : { loadHidden: true };
}
