// Finger presses on an inventory slot (phone): a long press of HOLD_MS uses the item, a short tap selects it, and the
// press is cancelled as soon as the finger moves more than MOVE_PX (the same threshold as src/mmo/gestures.js), so a
// scroll of the sheet never uses anything. Timers are injectable for node --test.
export const HOLD_MS = 450;
export const MOVE_PX = 6;

export function createPress({ onHold, onTap, onStart, onEnd, holdMs = HOLD_MS, movePx = MOVE_PX, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let press = null; // { id, x0, y0, timer, held }
  function end(kind) {
    if (!press) return;
    const p = press;
    press = null;
    clearTimer(p.timer);
    onEnd?.(p, kind);
  }
  return {
    get active() { return !!press; },
    /** What the press in progress is on (as given to down), or null. */
    get target() { return press ? press.target : null; },
    down(id, x, y, target) {
      end('cancel');
      press = { id, x0: x, y0: y, target, held: false, timer: 0 };
      const mine = press;
      press.timer = setTimer(() => {
        if (press !== mine) return;
        mine.held = true;
        press = null;
        onEnd?.(mine, 'hold');
        onHold?.(mine.target, mine);
      }, holdMs);
      onStart?.(press);
    },
    move(id, x, y) {
      if (!press || press.id !== id) return;
      if (Math.hypot(x - press.x0, y - press.y0) > movePx) end('cancel');
    },
    up(id) {
      if (!press || press.id !== id) return;
      const p = press;
      end('tap');
      onTap?.(p.target, p);
    },
    cancel: () => end('cancel'),
  };
}
