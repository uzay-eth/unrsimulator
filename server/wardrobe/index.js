// WARDROBE server part (docs/designs/wardrobe-christmas.md sections 3.3, 3.4 and 5): the season's stall and the worn
// accessories of a look. Attached by the economy module the way its market is (server/econ/index.js): it gets that
// module's own functions as dependencies and keeps no state of its own. Off unless WARDROBE_ENABLED=1.
//
// - The stall: econ_wd_buy { req, kind } buys one seasonal piece for Wolf Bucks. It runs through the economy module's
//   `act` (request ids, the stored answer of a repeat, the reply, the state push), and the charge and the item are one
//   store transaction (store.seasonBuyInTx: a `season_buy` ledger row). The checks here read only the server: its
//   switches, its clock, the season's list and the on-foot place test.
// - The look: `look.acc` lists the accessory ids of the pieces a holder wears (shared/econ-season.js accOf). The server
//   derives it from the worn rows and sets it on the holder's connections; nothing here ever reads it from a client.
import { bool } from '../core/config.js';
import { SEASON_SHOP, accOf, seasonPriceOf, seasonSaleOpen } from '../../shared/econ-season.js';
import { isUnrWear } from '../../shared/econ-unr.js';

export function isWardrobeEnabled(env = process.env) {
  return bool(env?.WARDROBE_ENABLED, false);
}

/** WARDROBE_SALE=0 stops the stall selling and changes nothing else (unset or anything else: the sale runs). */
export function isSaleStopped(env = process.env) {
  return bool(env?.WARDROBE_SALE, true) === false;
}

const sameList = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const QUAD_STALL_R = 14; // matches HUB_MARKET.radius in shared/quad-hub.js

/**
 * @param {object} deps
 *   env; hub (setLook); store (stateOf, seasonBuyInTx); year (footCheck);
 *   log(event, data); act(conn, holderId, msg, fn, after, ctx) and fail(code, extra) of the economy module.
 */
export function attachWardrobe({ env = process.env, hub, store, year, log = () => {}, act, fail }) {
  const on = isWardrobeEnabled(env);
  const stopped = isSaleStopped(env);

  /** The sale runs at `t` (the server's clock): the switch is on, the sale is not stopped, the season has not ended. */
  const saleOpen = (t) => on && !stopped && seasonSaleOpen(t);

  /** The stall place this connection stands at, on foot, or null (Quad Outfits stall when present, or Joe fallback). */
  function stallAt(conn) {
    const hs = year?.campus?.hubSpot?.('hub-outfits');
    if (hs && Number.isFinite(hs.x) && Number.isFinite(hs.z)) {
      let foot = null;
      try { foot = year.footCheck(conn, 'The Quad', Infinity); } catch { foot = null; }
      const x = Number(conn?.pos?.x), z = Number(conn?.pos?.z);
      if (foot?.ok && Number.isFinite(x) && Number.isFinite(z) && Math.hypot(x - hs.x, z - hs.z) <= QUAD_STALL_R) {
        return { place: 'The Quad', r: QUAD_STALL_R, label: 'the Quad Outfits stall' };
      }
    }
    for (const p of SEASON_SHOP.places) {
      let r = null;
      try { r = year.footCheck(conn, p.place, p.r); } catch { r = null; }
      if (r?.ok) return p;
    }
    return null;
  }

  /** econ_wd_buy { req, kind }: the checks of spec section 5 in their order; the store does the money and the item. */
  function onBuy(conn, holderId, msg, t) {
    act(conn, holderId, msg, () => {
      if (!on) return fail('season_off');
      if (!saleOpen(t)) return fail('season_closed');
      if (seasonPriceOf(msg.kind) == null) return fail('not_for_sale');
      if (!stallAt(conn)) return fail('not_at_place', { place: SEASON_SHOP.places[0].label });
      return store.seasonBuyInTx(holderId, msg.kind);
    }, null, seasonPriceOf(msg.kind) != null ? { kind: msg.kind } : null);
  }

  /** The accessory ids of what a holder wears; null when the worn rows cannot be read (the look is then left alone). */
  function wornAcc(holderId, allowUnr = false) {
    if (!on || !Number.isInteger(holderId)) return [];
    try {
      return accOf(store.stateOf(holderId).items
        .filter((w) => w.place === 'worn' && (allowUnr || !isUnrWear(w.kind)))
        .map((w) => w.kind));
    } catch (err) {
      log('econ_err', { where: 'wardrobe_acc', err: String(err?.message || err) });
      return null;
    }
  }

  /**
   * Set look.acc on one connection from what its holder wears (null: no holder, so none). Called wherever the economy
   * module applies worn colours. Writes only when the list differs, so a look is broadcast once per change.
   */
  function syncLook(conn, holderId, { allowUnr = false } = {}) {
    if (!conn || !conn.look || conn.closing || conn.closed) return false;
    const acc = wornAcc(holderId, allowUnr);
    if (acc === null) return false;
    const cur = Array.isArray(conn.look.acc) ? conn.look.acc : [];
    if (sameList(cur, acc)) return false;
    const look = { ...conn.look };
    if (acc.length) look.acc = acc; else delete look.acc;
    try { return hub.setLook?.(conn, look) === true; } catch (err) {
      log('econ_err', { where: 'wardrobe_look', err: String(err?.message || err) });
      return false;
    }
  }

  /** What econ_cfg carries for the client: nothing while the switch is off. `now` is the server's clock. */
  function cfg(t) {
    return on ? { wardrobe: { sale: saleOpen(t), endsAt: SEASON_SHOP.endsAt, now: t } } : {};
  }

  return { on, stopped, saleOpen, stallAt, onBuy, syncLook, cfg };
}
