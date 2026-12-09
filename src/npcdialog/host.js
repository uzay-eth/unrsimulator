// The conversation box's place in the page. src/main.js imports this small file first and tells it where the box
// lives; the box itself (index.js) is loaded only when someone opens it.
//
// Key order. The game's own key handler listens on `window` in the capture phase and stops some keys (the digits,
// Esc) before any later listener sees them. Listeners of one target and phase run in the order they were added, so
// this file adds its listener when it is first imported, before anything is installed. While nobody has claimed the
// keys the listener does nothing.
let claim = null;
let host = null;

/** fn(e) -> true when the key was used (it is then kept from every other handler); null to release. */
export function setKeyClaim(fn) {
  claim = typeof fn === 'function' ? fn : null;
}

/** Where the box mounts when it is first opened: { root, isMobile, getPlayer() -> { x, z } | null }. */
export function setNpcDialogHost(h) {
  host = h && h.root && typeof h.root.appendChild === 'function' ? { root: h.root, isMobile: !!h.isMobile, getPlayer: typeof h.getPlayer === 'function' ? h.getPlayer : null } : null;
}
export function npcDialogHost() {
  return host;
}

function onKeyDown(e) {
  if (!claim) return;
  let used = false;
  try { used = claim(e) === true; } catch (err) { console.error('[npcdialog] key', err); }
  if (used) { e.preventDefault(); e.stopImmediatePropagation(); }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('keydown', onKeyDown, true);
