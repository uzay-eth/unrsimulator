// Plain-English text for the market's error codes and its `why` reasons (spec 7 and 9).
// Only the market chunk imports this file, so a VITE_ECON=1 build without the market carries none of these sentences;
// installMarket adds marketErrorText to errors.js (addErrorText), so the result toasts speak for market actions too.
import { MARKET, MARKET_AWAY_TEXT, bandFor, itemById } from '../../shared/econ.js';
import { money, moneyName, moneyRange } from './money.js';

export const MARKET_ERROR_TEXT = Object.freeze({
  account_too_new: 'Your account must be 2 days old before you can sell on the market.',
  tasks_required: `Finish ${MARKET.minOwnTasks} study tasks before you sell on the market.`,
  price_band: 'That price is outside the allowed range for this item.',
  listing_cap: `You are at the listing limit: ${MARKET.maxOpen} open listings, ${MARKET.maxNewPerDay} new ones a day.`,
  listing_gone: 'That listing is gone: someone bought it, or it was cancelled. The list is refreshed.',
  price_changed: 'The price changed before you bought. The list is refreshed: check the new price.',
  self_buy: 'That is your own listing. Cancel it under My listings instead.',
  market_readonly: 'The market is read-only right now: buying and listing are paused.',
});

/** Why the server says you cannot list (or buy) yet: econ_state.mkt.why. */
export const MARKET_WHY_TEXT = Object.freeze({
  signed_in_only: 'Sign in to buy and sell on the market. Guests can look around.',
  level_required: `Reach Level ${MARKET.minLevel} to buy and sell on the market.`,
  account_too_new: MARKET_ERROR_TEXT.account_too_new,
  tasks_required: MARKET_ERROR_TEXT.tasks_required,
  visitor: 'The market is for students, not visitors.',
});
export const marketWhyText = (why) => MARKET_WHY_TEXT[why] || 'You cannot sell on the market right now.';

/** Is this the answer to a market action (the result's own action, or a bare ctx.t)? */
export const isMarketAction = (ctx) => /^econ_mkt_/.test(ctx?.action?.t || ctx?.t || '');

/**
 * Sentence for a market code, or null to leave it to errors.js. Codes shared with the rest of ECON (not_at_place,
 * level_required, ...) get a market sentence only for a market action: a study task at the Joe keeps its own text.
 * ctx carries the extras the server sends with a refusal: place, reason, unit, qtyLeft, min, max.
 */
export function marketErrorText(code, ctx = {}) {
  const mkt = isMarketAction(ctx);
  switch (code) {
    // listing and buying happen at the Market board (shared/econ.js MARKET_PLACE), on foot; browsing anywhere
    case 'not_at_place': return mkt ? MARKET_AWAY_TEXT : null;
    case 'must_walk': return mkt ? 'Walk to the Market board on foot: not on the broom, and not right after a teleport.' : null;
    case 'level_required': return mkt ? MARKET_WHY_TEXT.level_required : null;
    case 'signed_in_only': return mkt ? 'Sign in to trade on the market.' : null;
    case 'visitor': return mkt ? MARKET_WHY_TEXT.visitor : null;
    case 'silver_cap': return mkt ? `The seller cannot hold any more ${moneyName} right now. Buy fewer, or another listing.` : null;
    case 'price_band': {
      const it = itemById(ctx?.kind);
      const b = Number.isInteger(ctx?.min) && Number.isInteger(ctx?.max) ? { min: ctx.min, max: ctx.max } : bandFor(ctx?.kind);
      if (!b) return MARKET_ERROR_TEXT.price_band;
      return `${it ? it.name + ': t' : 'T'}he price must be ${moneyRange(b.min, b.max)} each.`;
    }
    case 'listing_cap':
      if (ctx?.reason === 'open') return `You already have ${MARKET.maxOpen} open listings. Cancel one, or wait for one to sell or end.`;
      if (ctx?.reason === 'daily') return `You listed ${MARKET.maxNewPerDay} times today. List again tomorrow (Reno time).`;
      return MARKET_ERROR_TEXT.listing_cap;
    case 'price_changed':
      return Number.isInteger(ctx?.unit) && ctx.unit > 0
        ? `The price changed to ${money(ctx.unit)} each before you bought. The list is refreshed.` : MARKET_ERROR_TEXT.price_changed;
    case 'listing_gone':
      return Number.isInteger(ctx?.qtyLeft) && ctx.qtyLeft > 0
        ? `Only ${ctx.qtyLeft} left on that listing. The list is refreshed: buy ${ctx.qtyLeft} or fewer.` : MARKET_ERROR_TEXT.listing_gone;
    default:
      return MARKET_ERROR_TEXT[code] || null;
  }
}
