// Windows of ECON (inventory, confirm dialogs) as layers: on the MMO window stack when it exists (its Esc closes the
// topmost one, MENU rule "one Esc, one layer"), else on a small stack of our own with the same Esc rule.

/**
 * A mandatory YEAR modal owns the screen: the Level-5 Declare Your Major window (src/year/academics/declare-gate.js:
 * .yr-gate-backdrop, shown while not [hidden]; no close) or a running class mini-game (src/year/academics/class-game/
 * ui.js: .cg-backdrop, in the DOM only while a lesson runs), or the Academic Advisor's advising dialogue (src/year/
 * academics/advisor/dialogue.js: .yr-adv-backdrop, full screen, shown while not [hidden]; it closes by ×, Esc or walking
 * away). DOM checks only, no measuring. While one shows, no ECON layer opens, the dock, the task dialogue and the Market
 * prompt step aside, and ECON's Esc does nothing.
 */
export function modalShowing(doc = globalThis.document) {
  const all = (sel) => [...(doc?.querySelectorAll?.(sel) || [])];
  const shown = (sel) => all(sel).some((n) => !n.hidden);
  return shown('.yr-gate-backdrop') || shown('.yr-adv-backdrop') || all('.cg-backdrop').length > 0;
}

/**
 * The MMO guide's "Active quest" note (src/mmo/guide/nevadafit.js createIntroNote: .mmo-qnote in .mmo-layer, z 30 over
 * the HUD) is showing: it opens and closes only by [hidden] (its × hides it; the quest stays). It sits where the study
 * tasks dock does (desktop under the tracker, phones in the corner column), so the dock, the task dialogue and the Joe
 * prompt step aside while it shows and come back when it is closed. DOM checks only, never its box.
 */
export function questNoteShowing(doc = globalThis.document) {
  // While CSS alone hides the note (a duel's .mmo-in-duel, an open dialogue's has-dlg) it is still "showing" here, so
  // the dock and the prompt keep out of its way a little longer than needed. That is safe: nothing is
  // covered, and they come back on the first tick after its × closes it.
  return [...(doc?.querySelectorAll?.('.mmo-qnote') || [])].some((n) => !n.hidden);
}

/**
 * "Loading campus details…" while it is drawn (src/ui/hud.js .real-loading-status: shown while src/real/skin.js sets
 * .is-streaming-campus on the .unr-ui root, and while calm's corner layout has room for it, so not .is-noroom). It is a
 * transient card that stands in or at the end of the ECON column on several shells (a phone's corner column; a desktop
 * without calm, src/ui/ui.css, the bottom-right corner where a short window's column ends), so on every shell the
 * study tasks, their dialogue and the Joe prompt wait while it shows. Classes and the DOM only, never its box.
 *
 * The wait is bounded: the chip goes when src/real/core/loader.js drains its queue (its finally, also after a failed
 * load), but a load that never settles (a fetch with no timeout) would keep it up for good, and the study tasks and the
 * Joe prompt with it. So after LOADING_WAIT_MS of one unbroken showing the chip no longer counts as busy and they come
 * back; the next time it goes and shows again, the wait starts over. `now` (ms) is for the tests.
 */
export const LOADING_WAIT_MS = 20000;
const loadingSince = new WeakMap(); // .unr-ui root -> when this showing of the chip was first seen
export function loadingShowing(doc = globalThis.document, now = Date.now()) {
  const roots = doc?.matches?.('.unr-ui') ? [doc] : [...(doc?.querySelectorAll?.('.unr-ui') || [])];
  let busy = false;
  for (const r of roots) {
    const drawn = r.classList.contains('is-streaming-campus')
      && [...r.querySelectorAll('.real-loading-status')].some((n) => !n.hidden && !n.classList.contains('is-noroom'));
    if (!drawn) { loadingSince.delete(r); continue; }
    if (!loadingSince.has(r)) loadingSince.set(r, now);
    if (now - loadingSince.get(r) < LOADING_WAIT_MS) busy = true;
  }
  return busy;
}

/**
 * The one "busy" check for the study-tasks dock, its Next dialogue and the Joe prompt: another HUD card has the spot
 * they would use, so they step aside and come back once it is gone. Classes and the DOM only, never a box:
 *   - the guide's "Active quest" note (questNoteShowing above);
 *   - the guide's Quest Complete card (src/mmo/guide/nevadafit.js createCompleteCard: .mmo-qdone, shown while not
 *     [hidden]);
 *   - the onboarding tutorial (src/onboard/tutorial-ui.js: .onb-tut-active on .unr-ui while its card is up; the
 *     prompt can show at Level 1 at the Joe and would paint over it);
 *   - the snowball duel panel, its end card and the duel invite (src/mmo/index.js .mmo-duel and .mmo-duel-end, the
 *     end card up to 6 s; src/mmo/ui.js inviteToast .mmo-invite: each in the DOM only while it shows) and the
 *     flight's "Land" bar (.mmo-land, shown while not [hidden]), all z 30 in .mmo-layer;
 *   - the "Loading campus details…" chip while it is drawn, on every shell, for at most LOADING_WAIT_MS of one
 *     showing (loadingShowing above).
 * The guide's map-pin card (.mmo-pin-card) is not here: clicking a study task sets a pin, so hiding the dock for it
 * would be wrong. It takes the quest tracker's slot, and dock.js places the dock around it as around the tracker.
 * `doc` may be the document or the .unr-ui root itself (market-install.js scopes to it).
 */
export function hudBusy(doc = globalThis.document, now = Date.now()) {
  const all = (sel) => [...(doc?.querySelectorAll?.(sel) || [])];
  const shown = (sel) => all(sel).some((n) => !n.hidden);
  if (questNoteShowing(doc) || shown('.mmo-qdone')) return true;
  if (shown('.mmo-duel') || shown('.mmo-duel-end') || shown('.mmo-invite') || shown('.mmo-land')) return true;
  if (loadingShowing(doc, now)) return true;
  return !!doc?.matches?.('.unr-ui.onb-tut-active') || all('.unr-ui.onb-tut-active').length > 0;
}

/**
 * The fixed order of the ECON HUD (econ.css "the ECON HUD slots"): a modal or a busy card first (modalShowing,
 * hudBusy: everything ECON steps aside), then the study task's Next dialogue, then the study-tasks card and the Joe's
 * Market prompt, which share the ECON column and so never meet. The loser hides; nothing moves out of the way, and
 * nothing is measured. The column gives way (classes, the DOM and media conditions only):
 *   - on every screen, to the Next dialogue (.econ-task-dlg, shown while not [hidden]): it owns the moment at the
 *     task's place and stands in the column's own slot (econ.css "the ECON HUD slots");
 *   - on a phone, to YEAR's building bar (src/year/academics/declare-ui.js .yr-bldg-bar, z 34, shown while not
 *     [hidden]), in both orientations: academics.css puts it full width across the column on a narrow portrait
 *     screen, and mmo.css between the touch zones at the top of a landscape one, where the column stands too.
 * The Christmas gift prompt is no part of this order: on a landscape phone the slot starts under it while it shows
 * (econ.css), elsewhere the slot is clear of it.
 * Here: the card's rule (the prompt's is market-install.js momentTaken, the same two).
 */
export function dockGivesWay({ doc = globalThis.document, compact = false } = {}) {
  const shown = (sel) => [...(doc?.querySelectorAll?.(sel) || [])].some((n) => !n.hidden);
  if (shown('.econ-task-dlg')) return true;
  return compact && shown('.yr-bldg-bar');
}

export function createLayers({ api, doc = document, win = window, blocked = () => modalShowing(doc) } = {}) {
  const own = []; // [{ id, el, onClose }]
  const viaMmo = new Map(); // id -> el
  const hudRoot = () => doc.querySelector?.('.ui-hud') || doc.getElementById?.('ui') || doc.body;

  function open(el, id, onClose) {
    // a mandatory YEAR modal is up: nothing opens over (or behind) it. Refused as if closed at once, so the caller's
    // own state (opened = false, its onClose) stays true to the screen.
    if (blocked()) {
      try { onClose?.(); } catch (e) { console.error('[econ] close', e); }
      return false;
    }
    // the same id again (a second Destroy or page dialog): the old one closes first, node and onClose included
    if (isOpen(id)) close(id);
    const mw = api?.mmo?.windows;
    if (typeof mw?.open === 'function') {
      // runs once, whoever closes the window (the MMO stack, its Esc, or close() below); a late call from an earlier
      // opening of the same id never closes this one
      const entry = { el, done: () => {
        if (viaMmo.get(id) !== entry) return;
        viaMmo.delete(id);
        try { onClose?.(); } catch (e) { console.error('[econ] close', e); }
      } };
      viaMmo.set(id, entry);
      mw.open(el, { id, onClose: entry.done });
      if (!el.isConnected) hudRoot()?.append(el); // the MMO layer is not there yet (HUD not built)
      return true;
    }
    const i = own.findIndex((w) => w.id === id);
    if (i >= 0) own.splice(i, 1);
    own.push({ id, el, onClose });
    if (!el.isConnected) hudRoot()?.append(el);
    return true;
  }

  function close(id) {
    if (viaMmo.has(id)) {
      const w = viaMmo.get(id);
      let closed = false;
      try { closed = !!api?.mmo?.windows?.close?.(id); } catch (e) { console.error('[econ] close', e); }
      // the stack did not know it (or did not call back): close it here, and onClose still runs
      if (viaMmo.get(id) === w) {
        if (!closed) w.el.remove?.();
        w.done();
      }
      return true;
    }
    const i = own.findIndex((w) => w.id === id);
    if (i < 0) return false;
    const [w] = own.splice(i, 1);
    w.el.remove?.();
    try { w.onClose?.(); } catch (e) { console.error('[econ] close', e); }
    return true;
  }

  const isOpen = (id) => viaMmo.has(id) || own.some((w) => w.id === id);
  const count = () => viaMmo.size + own.length;
  const top = () => (own.length ? own[own.length - 1].id : null);
  const closeAll = () => { for (const id of [...viaMmo.keys(), ...own.map((w) => w.id)].reverse()) close(id); };

  /**
   * The mandatory modal came up while ECON windows were open: they close (a cancel: no action is sent), topmost
   * first. Nothing of ECON stays behind the modal, so no Esc meant for it can close an ECON window there (the MMO
   * stack's own Esc listener in src/mmo/index.js runs before the modal's and closes its topmost window).
   */
  function sweep() {
    if (!count() || !blocked()) return false;
    closeAll();
    return true;
  }

  // Esc on our own stack: capture, one layer per press, before the HUD's handler sees it
  const onKey = (e) => {
    if (e.key !== 'Escape' || !own.length || e.repeat) return;
    // the Declare window or a class mini-game is up: its own Esc rule holds (sweep() already closed ours)
    if (blocked()) return;
    // an earlier listener already used this press (an onboarding dialog, say): one Esc, one layer. The HUD's own
    // handler yields Esc while an ECON window is open (src/ui/hud.js), so it never gets here having closed a panel.
    if (e.defaultPrevented) return;
    e.preventDefault();
    e.stopImmediatePropagation?.();
    e.stopPropagation?.();
    close(top());
  };
  win?.addEventListener?.('keydown', onKey, true);

  return {
    open,
    close,
    isOpen,
    top,
    get count() { return count(); },
    /** A mandatory YEAR modal shows (no ECON layer may open now). */
    get blocked() { return !!blocked(); },
    sweep,
    onKey,
    dispose() {
      win?.removeEventListener?.('keydown', onKey, true);
      for (const id of [...viaMmo.keys(), ...own.map((w) => w.id)]) close(id);
    },
  };
}
