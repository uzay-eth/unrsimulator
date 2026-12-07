// The gestures that open a person's menu on a surface of the game (the 3D view; on a phone also the look layer):
// a short right click of the mouse, or a long press of a finger. A left click of the mouse comes through the engine
// instead (engine.worldClick), which also decides whether to walk.
import { isShortRightClick, pressStart, trackPress, stillHeld } from '../engine/mouse.js';

// tryOpen(x, y): open the menu of whoever is at that point of the screen; true when one opened.
// onHeld(x, y): a long press opened a menu at that point (the caller swallows the click that follows the finger's lift).
export function personGestures(surface, { tryOpen, onHeld, holdMs = 470 }) {
  let press = null, timer = 0;
  const cancel = () => { clearTimeout(timer); press = null; };
  surface.addEventListener('contextmenu', (e) => e.preventDefault());
  surface.addEventListener('pointerdown', (e) => {
    cancel();
    if (!e.isPrimary || (e.button !== 0 && e.button !== 2)) return;
    // the press remembers Ctrl: on a Mac, Ctrl+click is the right click, and with Ctrl the scoop key it must not
    // open a menu by surprise
    press = pressStart(e);
    if (e.pointerType === 'touch') timer = setTimeout(() => { if (press && tryOpen(press.x0, press.y0)) onHeld?.(press.x0, press.y0); cancel(); }, holdMs);
  });
  surface.addEventListener('pointermove', (e) => {
    if (!press) return;
    if (Math.hypot(e.clientX - press.x0, e.clientY - press.y0) > 6) { cancel(); return; }
    // the mouse: the same measure of movement as the camera's (src/engine/input.js), so a right-drag that turns the
    // view opens nothing, however short
    if (e.pointerId !== press.id) return;
    // the button it began with was let go where the page did not hear of it (two buttons at once, a window in between)
    if (e.pointerType !== 'touch' && !stillHeld(press, e.buttons)) { cancel(); return; }
    trackPress(press, e.clientX, e.clientY);
  });
  // the menu opens when the right button comes up, and only that button
  surface.addEventListener('pointerup', (e) => { if (press?.id === e.pointerId && e.button === 2 && isShortRightClick(press)) tryOpen(e.clientX, e.clientY); cancel(); });
  surface.addEventListener('pointercancel', cancel);
  surface.addEventListener('lostpointercapture', cancel);
  globalThis.addEventListener?.('blur', cancel);
  return cancel;
}
