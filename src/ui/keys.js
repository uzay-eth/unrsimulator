// Enter and Space on a focused button. In play Enter opens the chat and Space jumps, whatever has the focus: HUD
// buttons are pressed with the mouse or a finger and give their focus back (noStickyFocus in util.js). Two surfaces are
// different, because a keyboard walks through them with Tab: an open MMO window (Esc opens the System window) or duel invite, and
// the open calm menu list. A button, link or summary focused inside one of them keeps Enter and Space, so the key presses
// it as in any dialog (issue #105, the notes after PR #173: from the keyboard nothing in the System window could be
// pressed). Pure: `e` needs key, code, target.closest and target.matches.
export const KEY_SURFACES = '.mmo-win, .mmo-invite, .calm-menu-open .hud-tools, .calm-menu-open .calm-menu-head, .onb-rename-card';
const PRESSABLE = 'button, a[href], summary, [role="button"]';
const NATIVE = 'button, a[href], summary';
export function buttonKeepsKey(e) {
  if (!e || e.ctrlKey || e.metaKey || e.altKey) return false;
  if (e.key !== 'Enter' && e.code !== 'Space') return false;
  const t = e.target;
  if (!t || typeof t.closest !== 'function' || typeof t.matches !== 'function') return false;
  return t.matches(PRESSABLE) && !t.disabled && t.getAttribute?.('aria-disabled') !== 'true' && !!t.closest(KEY_SURFACES);
}
/** A kept key on something that is a button only by its role (a div with role="button" and a click handler, such as
 *  the people chip in the menu's head): the browser does not press it on Enter or Space, so the HUD clicks it. */
export function keptKeyNeedsClick(e) { return buttonKeepsKey(e) && !e.repeat && !e.defaultPrevented && !e.target.matches(NATIVE); }

/** The HUD's two listeners for a kept key (src/ui/hud.js adds them). The game hears Enter and Space on `window`
 *  (the jump and the Paint the N key as the event bubbles there): a kept key is stopped at `document` on its way up,
 *  after the button and anything around it has heard it, so the browser presses the button and nobody jumps. */
export function keepButtonKeys(doc = document) {
  doc.addEventListener('keydown', (e) => {
    if (!buttonKeepsKey(e)) return;
    if (keptKeyNeedsClick(e)) { e.preventDefault(); e.target.click(); }
    e.stopPropagation();
  });
}
