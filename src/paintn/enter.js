// Enter at the trailhead card. May this keydown start the climb? A typing field or a focused button keeps its Enter,
// except the calm HUD's Menu button: Esc on the calm menu leaves the focus there, so the card wins, the button is not
// pressed as well, and it loses the focus (a held or second Enter must not press it during the climb).
export function enterStartsPaintN(e) {
  const t = e.target;
  if (t?.classList?.contains('calm-menu-btn')) { e.preventDefault(); t.blur(); return true; }
  return !(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'BUTTON'));
}

// What counts as something open on top of the trailhead card and its tag: the full map, a HUD panel, the emote wheel,
// a dialogue, and (issue #105, from the review of PR #173) an MMO window or the calm HUD's menu list. While one is
// open the card is not shown, so it cannot cover the window's buttons and Enter cannot start the climb underneath it.
// The person menu and a duel invite are small and pass by themselves: they do not count (src/mmo sets mmo-has-win
// for the real windows only).
export const OVERLAY_SEL = '.unr-ui .fullmap:not([hidden]), .unr-ui .modal:not([hidden]), .unr-ui .wheel:not([hidden]), .unr-ui .dlg:not([hidden]), .unr-ui .mmo-has-win, .unr-ui .calm-hud.calm-menu-open';
