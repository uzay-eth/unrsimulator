// When a player who holds a Christmas Gift is offered to open it, and what the offer says
// (docs/designs/santa-sleigh.md section 11). The offer is the HUD's own dialogue box with one action button: that box
// has a place at every page size and the rest of the HUD already makes room for it, so nothing new floats over the
// game. No DOM is built or measured here; src/season/index.js passes in the HUD calls and the two questions below.
import { GIFT_LIST_TEXT } from '../../shared/season.js';

export const OFFER_ID = 'season-gift';
export const OFFER_NAME = 'Christmas Gift';
export const OFFER_ROLE = 'from Santa';
export const OFFER_ACTION = 'Open gift';
/** The player has stood on foot this long without moving before the box comes up. */
export const STILL_MS = 800;
/** Less than this far between two checks (a quarter of a second apart) counts as standing. */
export const STILL_STEP_M = 0.15;
/** A box that was closed without opening the gift comes back after this long, at the next standstill. */
export const OFFER_AGAIN_MS = 5 * 60_000;
/** After an opened gift, the next one held is offered after this long (time to read what came out). */
export const AFTER_ANSWER_MS = 1500;
/** After a refusal (the payment could not be made just now), the offer waits this long. */
export const AFTER_REFUSAL_MS = 60_000;

/** The button: one press opens one gift. */
export function offerAction(held) {
  const n = Math.max(1, Math.floor(Number(held) || 1));
  return n === 1 ? OFFER_ACTION : `Open 1 of ${n}`;
}

export function offerText(held) {
  const n = Math.max(1, Math.floor(Number(held) || 1));
  // short on purpose: the box is narrow on a small phone held sideways
  return `${n === 1 ? 'Open it by Jan 13.' : 'Open them by Jan 13.'} ${GIFT_LIST_TEXT}`;
}

/**
 * createGiftOffer({ show, close, isBusy, isOurs, open, now }) -> { update, noteCaught, reset, press }
 *   show(npc)   the HUD's dialogue call: { id, name, role, lines, action: { label, run } }
 *   close()     closes the HUD's dialogue box
 *   isBusy()    true while a dialogue, a window, chat typing or another prompt has the player's attention
 *   isOurs()    true while the dialogue box on screen is this offer
 *   open()      asks the server to open one gift; true when the request went out
 */
export function createGiftOffer({ show, close, isBusy, isOurs, open, now = Date.now } = {}) {
  let due = -Infinity;     // no offer before this time
  let stillSince = null;   // since when the player has stood on foot
  let lx = NaN, lz = NaN;
  let shown = false;       // the offer is the box on screen
  let waiting = false;     // the button was pressed and the answer is not here yet

  /** The button of the box. */
  function press() {
    shown = false;
    close?.();
    if (open?.() === true) waiting = true;
  }

  /** A gift was just caught: it is offered at the next standstill, whatever was put off before. */
  function noteCaught() { due = -Infinity; }

  /** The connection or the sign-in changed: nothing held is known; an offer on screen goes away. */
  function reset() {
    if (shown && isOurs?.()) close?.();
    shown = false; waiting = false; due = -Infinity; stillSince = null;
  }

  /**
   * Four times a second. held: gifts held; opening: a request is on its way; refusedAt: when the latest open was
   * refused (null: it was not); playing; onFoot; x, z: where the player is.
   */
  function update({ held = 0, opening = false, refusedAt = null, playing = false, onFoot = false, x = NaN, z = NaN } = {}) {
    const t = now();
    const moved = !(Math.hypot(x - lx, z - lz) <= STILL_STEP_M);
    lx = x; lz = z;
    if (moved || !onFoot || !playing) stillSince = null;
    else if (stillSince == null) stillSince = t;

    if (waiting && !opening) {
      waiting = false;
      due = refusedAt != null && t - refusedAt < AFTER_REFUSAL_MS ? refusedAt + AFTER_REFUSAL_MS : t + AFTER_ANSWER_MS;
    }
    if (shown) {
      if (!isOurs?.()) shown = false;                               // closed, walked away from, or replaced by another talk
      else if (held < 1 || !playing) { shown = false; close?.(); }  // nothing left to open
      return false;
    }
    if (held < 1 || !playing || !onFoot || waiting || opening) return false;
    if (t < due || stillSince == null || t - stillSince < STILL_MS) return false;
    if (isBusy?.() !== false) return false;
    show?.({ id: OFFER_ID, name: OFFER_NAME, role: OFFER_ROLE, lines: [offerText(held)], action: { label: offerAction(held), run: press } });
    shown = true;
    due = t + OFFER_AGAIN_MS;
    return true;
  }

  return {
    update, noteCaught, reset, press,
    get shown() { return shown; },
    get waiting() { return waiting; },
  };
}
