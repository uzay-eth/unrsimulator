// The money's name on screen, the one money formatter of the ECON client: no other src/econ file formats money
// (money-name.test.mjs checks that none imports formatSilver / formatMoney from shared/econ.js). The name comes from
// shared/econ.js (MONEY_NAME, "Wolf Bucks"); one of them is "1 Wolf Buck" (|n| = 1), every other amount, 0 too, is
// "Wolf Bucks", and a range keeps the plural ("1–400 Wolf Bucks each"). shared/econ.js formatMoney stays plural (a
// follow-up for shared); the client does not use it. Internal names stay (state.silver, the not_enough_silver and
// silver_cap codes, CSS classes). The short label (MONEY_SHORT, "WB") is used only where the full name does not fit,
// and only by CSS (moneyEl below): the text and the aria-label keep the full name.
import { MONEY_NAME, MONEY_SHORT } from '../../shared/econ.js';
import { h } from '../ui/util.js';

export const moneyName = MONEY_NAME;
export const moneyShort = MONEY_SHORT;
/** One of it: "Wolf Buck" (a plural name ending in s loses it; a name without one stays as it is). */
export const moneyNameOne = /[^s]s$/.test(MONEY_NAME) ? MONEY_NAME.slice(0, -1) : MONEY_NAME;

const whole = (n) => (Number.isFinite(Number(n)) ? Math.trunc(Number(n)) : 0);

/** "1,240": the amount alone, grouped (no money name; never "1,240 Wolf"). */
export function amount(n) {
  const value = whole(n);
  return `${value < 0 ? '-' : ''}${String(Math.abs(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

/** The name for this many: "Wolf Buck" for 1 (and -1), "Wolf Bucks" for anything else, 0 included. */
export const moneyUnit = (n) => (Math.abs(whole(n)) === 1 ? moneyNameOne : moneyName);

/** "1,240 Wolf Bucks", "1 Wolf Buck", "0 Wolf Bucks". */
export const money = (n) => `${amount(n)} ${moneyUnit(n)}`;

/** A price range, always plural: "1–400 Wolf Bucks". */
export const moneyRange = (min, max) => `${amount(min)}–${amount(max)} ${moneyName}`;

/**
 * A money figure as a node: `<span class="cls" data-money-short="WB">1,240 <span class="econ-money-u">Wolf Bucks</span></span>`.
 * Its text is the full name. Where a container is too narrow for it, CSS shows the short label instead
 * (market.css: .econ-money-u { display: none } and ::after { content: attr(data-money-short) } on the figure);
 * aria-label and title keep the full name, so a screen reader and a hover always say "Wolf Bucks" ("Wolf Buck" for 1).
 */
export function moneyEl(cls, n, { label = null } = {}) {
  const el = h('span', cls);
  fillMoney(el, n, { label });
  return el;
}
export function fillMoney(el, n, { label = null } = {}) {
  el.replaceChildren(amount(n) + ' ', h('span', 'econ-money-u', moneyUnit(n)));
  el.setAttribute('data-money-short', moneyShort);
  el.setAttribute('aria-label', label || money(n));
  el.setAttribute('title', money(n));
  return el;
}
