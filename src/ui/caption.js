// Where the big caption goes (the place name after a jump from search, "Drag to look around"): issue #39.
// The caption is centred above the bottom controls. A long place name wraps to two or three lines on a phone and then
// reached down onto the Chat bar, the snow row or the buttons. hud.js lays the caption out at its usual place, measures
// it and the controls drawn at that moment, and lifts it by what this returns. Pure.
// Boxes are { left, top, right, bottom } in CSS pixels. `box` is the caption at its usual place; `obstacles` are the
// controls and HUD items on screen; `ceil` is the highest the caption's top may go: the top of the safe area (under a
// notch or the status bar, not the top of the screen).
// Returns the lift in pixels (0 = stays): the smallest one that keeps one `gap` from every obstacle. With no free
// band (a very small screen) it stays where it was: it is on screen for a few seconds and takes no taps.
export function captionLift({ box, obstacles = [], gap = 8, ceil = 0 } = {}) {
  if (!box) return 0;
  const hits = (lift, o) => box.left < o.right + gap && box.right > o.left - gap && box.top - lift < o.bottom + gap && box.bottom - lift > o.top - gap;
  const clear = (lift) => box.top - lift >= ceil && !obstacles.some((o) => hits(lift, o));
  if (clear(0)) return 0;
  // the only lifts worth trying put the caption's bottom one gap above an obstacle it meets on the way up
  const tries = obstacles.filter((o) => box.left < o.right + gap && box.right > o.left - gap).map((o) => box.bottom - (o.top - gap)).filter((l) => l > 0).sort((a, b) => a - b);
  // whole pixels, and it is the rounded lift that has to be clear (rounding up after the check could push the top past
  // `ceil` or onto an obstacle above by a fraction of a pixel)
  for (const l of tries) { const c = Math.ceil(l); if (clear(c)) return c; }
  return 0;
}

// What the caption keeps clear of, as drawn at the moment: the touch controls (not the touch layer's full-screen boxes,
// which draw nothing), the snow row and its buttons, the quick bar, the chat, the Talk prompt, a selected person's
// panel, the MMO bar with its scrolls and quest tracker, the year chip and its bars, and the top corners' items.
export const CAPTION_CLEAR = '.touch-btn, .joy-base, .snow-carry-row, .snow-throw-btn, .snow-scoop-btn, .qbar, .chat, .chat-feed, .chat-moba-btn, .talk-hint, .tgt, '
  + '.mmo-bottom, .mmo-scrolls, .mmo-tracker, .mmo-qnote, .yr-hud:not([hidden]) .yr-hud-anchor > *, .calm-clock, .calm-menu-btn, .hud-tr .minimap, .calm-place, .help-hint, .real-loading-status, .hud-hint.show, .hud-tl .chip';
