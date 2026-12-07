// The rules of the mouse on desktop (pure, for node --test). Touch never comes through here: the touch layer of
// src/ui feeds the camera and the taps itself.
//
//   right button held and dragged   turns the camera (and nothing else: no menu, no walk)
//   left click on the ground        walks there; on a person, opens their menu (the engine asks src/mmo first)
//   left press that drags           nothing
//   short right click on a person   their menu (src/mmo), as before
//   Ctrl + left click               nothing: on a Mac that is a right click
//   a press begun over a panel      nothing; begun with a small menu open: that menu closes, nobody walks
export const DRAG_PX = 6;         // movement (sum of |dx| + |dy|) from which a press is a drag
export const CLICK_MAX_MS = 800;  // a press held longer than this without moving is not a click

// A press of the mouse, and how far it has moved since. The camera (src/engine/input.js) and the person menu
// (src/mmo) follow the same press with this one measure, so that no movement is a camera drag to the one and still a
// click to the other.
export function pressStart(e) {
  return { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, button: e.button, ctrl: !!e.ctrlKey, moved: 0 };
}
export function trackPress(press, x, y) {
  press.moved += Math.abs(x - press.x) + Math.abs(y - press.y);
  press.x = x; press.y = y;
  return press.moved;
}
// is the button of this press still down, by the `buttons` of a later event? (a release the page never heard of:
// the window lost focus, or another button was pressed and this one let go)
export function stillHeld(press, buttons) {
  if (!Number.isFinite(buttons)) return true;
  return (buttons & (press.button === 2 ? 2 : press.button === 1 ? 4 : 1)) !== 0;
}

// does moving the mouse with this button held turn the camera?
export function dragTurnsCamera(press) { return !!press && press.button === 2 && press.moved >= DRAG_PX; }

// is the release of this press a click on the world (walk there / pick what is under it)?
export function isWorldClick(press, heldMs) {
  if (!press || press.button !== 0) return false;
  if (press.ctrl) return false;               // Ctrl + click: a Mac's right click
  if (press.ui === 'panel') return false;     // it began over an open window or dialog: the click is that window's
  if (press.moved >= DRAG_PX) return false;   // a drag
  return heldMs < CLICK_MAX_MS;
}

// is the release of this press a short right click (the person menu), not the end of a camera drag?
export function isShortRightClick(press) { return !!press && press.button === 2 && !press.ctrl && press.moved < DRAG_PX; }

// Keys the game uses that the browser would take with Ctrl held (Ctrl is the scoop and dive key). preventDefault
// keeps the page from saving, bookmarking, searching, printing and so on while the player holds Ctrl. Some
// combinations never reach a page and cannot be stopped: Ctrl+W, Ctrl+T, Ctrl+N, Ctrl+Tab and their Shift forms.
// Left to the browser on purpose: Ctrl+R (reload) and Ctrl+C (copy), though R and C are game keys too; and with
// Shift also held, everything but the movement keys (Ctrl+Shift+I and J open the developer tools).
const MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
export const CTRL_GAME_KEYS = new Set([...MOVE_KEYS, 'KeyF', 'KeyX', 'KeyZ', 'KeyG', 'KeyI', 'KeyM', 'KeyH', 'KeyJ', 'KeyB', 'KeyP',
  'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8']);
const CTRL_SHIFT_KEYS = new Set(MOVE_KEYS); // Shift is "run": Ctrl+Shift with a movement key is still the game's
export const CTRL_UNSTOPPABLE = ['Ctrl+W', 'Ctrl+T', 'Ctrl+N', 'Ctrl+Tab', 'Ctrl+Shift+W', 'Ctrl+Shift+T', 'Ctrl+Shift+N'];
export function ctrlComboToStop(e, playing) {
  if (!playing || !e.ctrlKey || e.metaKey || e.altKey) return false;
  return (e.shiftKey ? CTRL_SHIFT_KEYS : CTRL_GAME_KEYS).has(e.code);
}
export const isCtrlKey = (code) => code === 'ControlLeft' || code === 'ControlRight';
// does Ctrl, as held now, dive on the broom? Not with Alt: AltGr on a Windows keyboard arrives as Ctrl + Alt.
export function ctrlDives(keys) {
  return !!keys && (keys.has('ControlLeft') || keys.has('ControlRight')) && !keys.has('AltLeft') && !keys.has('AltRight');
}
