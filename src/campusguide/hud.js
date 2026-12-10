// Campus Guide: the small page rules src/campusguide/index.js follows (pure; no three.js, no DOM of its own, so
// src/npc/campus-guide.test.mjs tests them). Which screens make a press on the bubble mean nothing, whether the page is
// signed in, and when the desktop "[Enter] to chat" pill stops pulsing.

// Anything over the world: then a press where the bubble projects is not a walk to Sage. src/engine/engine.js PANELS
// and MENUS (a HUD modal, a dialogue, the chat being typed in, an MMO window, a chapter screen, a person's menu), plus
// another character's conversation box (src/npcdialog/index.js sets .npcdlg-open on its root, the #ui element, not on
// .ui-hud), YEAR's academics directory (src/year/academics/declare-ui.js .yr-dir-backdrop) and the open chat box
// (src/ui/chat.js .chat.is-moba.is-active; src/mmo/index.js chatBoxActive).
export const GUIDE_BUSY = [
  '.ui-hud.has-modal', '.ui-hud.has-dlg', '.ui-hud.chat-typing', '.ui-hud.mmo-has-win', '.ui-hud.yr-has-modal',
  '.mmo-pmenu', '.calm-menu-open',
  '.npcdlg-open', '.yr-dir-backdrop', '.chat.is-moba.is-active',
].join(', ');

/** Is anything open over the world? (No page: nothing is.) */
export function pageBusy(doc = globalThis.document) {
  try { return !!doc?.querySelector?.(GUIDE_BUSY); } catch { return false; }
}

/** The page's own signed-in state (src/net/link.js auth.account, as src/ui/chat.js reads it). */
export function signedIn(net) {
  return !!(net?.auth?.account || net?.account);
}

/**
 * The desktop pill pulses until this browser has opened the chat once: the input got focus, the pill was clicked, or
 * the chat panel became open for any reason (a visitor has no input: the form is hidden and Enter focuses the guest
 * button). seen() -> was it opened before (localStorage); store() remembers it; show(pulse) sets the pill.
 * -> { start(), seen(), open(isOpen) }: start() for each chat attached, seen() on a focus or a click, open() every frame.
 */
export function createPillPulse({ seen, store, show }) {
  let done = false, wasOpen = null;
  const api = {
    start() { done = !!seen(); wasOpen = null; show(!done); },
    seen() { if (done) return; done = true; store(); show(false); },
    open(isOpen) { const o = !!isOpen; if (wasOpen === false && o) api.seen(); wasOpen = o; },
    get pulsing() { return !done; },
  };
  return api;
}
