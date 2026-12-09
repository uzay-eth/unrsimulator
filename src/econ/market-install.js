// installMarket: the Market window and its entry points (spec 7.1 and 11): a "Market" button in the inventory (browse
// from anywhere), an "Open the Market" prompt while standing at the Market board (shared/econ.js MARKET_PLACE, the one
// entry for the place: a point and a radius; the player's position is read here for display only, the server checks
// on foot), and the sale toasts (econ_mkt_sold now, soldWhileAway once after hello). The prompt is generic: it names the
// board, never what stands there. Loaded by install.js only in a VITE_ECON_MARKET=1 build, and only once econ_cfg says
// the market is on or read-only. No CSS import here, so node --test can load it.
import { h } from '../ui/util.js';
import { MARKET_PLACE, MARKET_PROMPT_TEXT, atMarketPlace } from '../../shared/econ.js';
import { money } from './money.js';
import { itemInfo } from './model.js';
import { createMarket, soldText, awayText } from './market.js';
import { addErrorText } from './errors.js';
import { marketErrorText } from './market-errors.js';
import { hudBusy } from './layers.js';

/**
 * Toast text for a market action the server accepted. As in install.js's okText: every money figure comes from the
 * econ_result (bought.total, fee), never from the client's own sums or the price typed in, and no toast states a
 * money total (the window shows it from the next econ_state).
 */
export function marketOkText(res) {
  const a = res?.action || {};
  const pos = (v) => (Number.isInteger(v) && v > 0 ? v : null);
  switch (a.t) {
    case 'econ_mkt_buy': {
      const b = res.bought && typeof res.bought === 'object' ? res.bought : {};
      const kind = typeof b.kind === 'string' ? b.kind : res.meta?.kind;
      const qty = pos(b.qty) || pos(a.qty) || 1;
      const total = pos(b.total);
      return `Bought ${qty}× ${itemInfo(kind).name}${total ? ' for ' + money(total) : ''}.`;
    }
    case 'econ_mkt_list': {
      const fee = pos(res.fee);
      return `Listed ${pos(a.qty) || 1}× ${itemInfo(res.meta?.kind).name}.${fee ? ` Fee: ${money(fee)}.` : ''}`;
    }
    case 'econ_mkt_cancel':
      return 'Listing cancelled. The items are back in your inventory.';
    default:
      return null;
  }
}

/** Is the player at the Market board now? `p` is the player ({ x, z }) or null. Display only. */
export function playerAtMarket(p, place = MARKET_PLACE) {
  return !!p && atMarketPlace(Number(p.x), Number(p.z), place);
}

export function installMarket({
  client, layers, inv = null, toast = () => {}, doc = document, win = window, autoFocus = () => true, closePanels = () => {}, setTimer, clearTimer,
  isCompact = null, windowOpen = () => (layers?.count || 0) > 0, onPrompt = null, host = null,
  // player(): the player's position ({ x, z }) or null; catalogOpts(): { credits120 }; showPlace(id, mapName, title):
  // a guide pin to a place on the map (truthy when set); extraPlace / places: optional Quad stall spot + map list
  player = () => null, catalogOpts = () => ({}), showPlace = null, extraPlace = null, places = null,
} = {}) {
  const offErrors = addErrorText(marketErrorText);
  const showWay = typeof showPlace === 'function' ? () => {
    const res = showPlace('market', MARKET_PLACE.name, `List and buy at the ${MARKET_PLACE.name}`);
    if (!res) toast(`The ${MARKET_PLACE.name} is not on the map yet.`);
    return res;
  } : null;
  const readSpot = (s) => (s && Number.isFinite(s.x) && Number.isFinite(s.z) && Number.isFinite(s.r)
    ? { x: s.x, z: s.z, r: s.r } : null);
  let spot = readSpot(typeof extraPlace === 'function' ? extraPlace() : extraPlace);
  let movedPlace = null;
  function syncPlace(nextSpot) {
    if (nextSpot) {
      const list = typeof places === 'function' ? places() : places;
      const entry = Array.isArray(list) ? list.find((p) => p && p.name === MARKET_PLACE.name) : null;
      if (entry) {
        if (!movedPlace || movedPlace.entry !== entry) movedPlace = { entry, x: entry.x, z: entry.z };
        entry.x = nextSpot.x;
        entry.z = nextSpot.z;
      }
    } else if (movedPlace) {
      movedPlace.entry.x = movedPlace.x;
      movedPlace.entry.z = movedPlace.z;
      movedPlace = null;
    }
  }
  syncPlace(spot);
  const atMarket = () => {
    try {
      const p = player();
      return playerAtMarket(p) || (!!spot && playerAtMarket(p, spot));
    } catch { return false; }
  };
  const base = createMarket({ client, layers, toast, doc, win, autoFocus, atMarket, catalogOpts, showWay, ...(setTimer ? { setTimer } : {}), ...(clearTimer ? { clearTimer } : {}) });
  // opening the window closes the HUD's panels (Settings, Map), as the inventory does: one Esc then closes one layer
  const market = Object.assign(Object.create(base), {
    open(tab) { if (!base.isOpen) closePanels(); return base.open(tab); },
    toggle(tab) { if (base.isOpen) base.close(); else market.open(tab); },
  });
  const seenAway = new Set();
  const on = () => client.active && client.cfg.market !== 'off';

  // ---- inventory: "Market" next to the money and Sort: browse from anywhere (Buy), trade at the board
  const invBtn = h('button', 'econ-btn econ-mkt-open', 'Market');
  invBtn.type = 'button';
  invBtn.setAttribute('aria-label', 'Open the Market: browse from anywhere, trade at the Market board');
  invBtn.addEventListener('click', () => { if (on()) market.open(atMarket() ? null : 'buy'); });
  const invFoot = inv?.el?.querySelector?.('.econ-foot');
  if (invFoot) {
    const sort = invFoot.querySelector('.econ-sort');
    if (sort) invFoot.insertBefore(invBtn, sort); else invFoot.append(invBtn);
  }

  // ---- the prompt at the Market board: in the ECON column under the study-tasks card (host: dock.js .econ-col; econ.css
  // places the column), so the two never meet; where there is no card, it stands at the card's place alone
  const prompt = h('div', 'econ-mkt-prompt');
  prompt.hidden = true;
  prompt.setAttribute('role', 'region');
  prompt.setAttribute('aria-label', MARKET_PLACE.name);
  const pText = h('span', 'econ-mkt-prompt-t');
  pText.append(h('strong', '', MARKET_PLACE.name), h('small', '', 'Buy and sell Skill Books and clothing'));
  const pBtn = h('button', 'econ-btn econ-mkt-prompt-btn', MARKET_PROMPT_TEXT);
  pBtn.type = 'button';
  pBtn.addEventListener('click', () => market.open());
  prompt.append(pText, pBtn);
  const hudRoot = () => doc.querySelector?.('.ui-hud') || doc.getElementById?.('ui') || doc.body;
  const hostEl = () => (typeof host === 'function' ? host() : host) || hudRoot();

  /**
   * Something else owns the moment, so the prompt steps aside and comes back at its place once that is over. Class and
   * DOM checks only (no measuring): the HUD toast while it shows (src/ui/dialogue.js: .show is added each time, and the
   * toast ends by getting [hidden], not by losing .show; a toast fired again keeps it shown), a hunt pickup toast (each
   * is a child of .hunt-toasts until it is removed), the open calm menu, and every HUD card the study-tasks dock steps
   * aside for (layers.js hudBusy: the "Active quest" note, the Quest Complete card, the onboarding tutorial, a duel, a
   * duel invite, the Land bar). Also what the whole ECON column gives way to (layers.js dockGivesWay): on every screen
   * the study task's Next dialogue while it shows (dock.js .econ-task-dlg, in the column's slot: you came to that place
   * for that task; the prompt comes back once you press Next or walk on), and on a phone YEAR's building bar.
   */
  // the phone's stacked column (a compact touch HUD); a compact desktop keeps ECON in the right column, clear of the bar
  const phoneUi = (root) => !!root?.classList.contains('compact') && root.classList.contains('is-mobile');
  const compactNow = () => (typeof isCompact === 'function' ? !!isCompact() : phoneUi(hudRoot()?.closest?.('.unr-ui')));
  function momentTaken() {
    const scope = hudRoot()?.closest?.('.unr-ui') || doc;
    const all = (sel) => [...(scope.querySelectorAll?.(sel) || [])];
    if (all('.toast.show').some((n) => !n.hidden)) return true;
    if (all('.hunt-toasts').some((n) => n.children.length > 0)) return true;
    if (hudBusy(scope)) return true;
    if (all('.econ-task-dlg').some((n) => !n.hidden)) return true;
    if (compactNow() && [...(doc.querySelectorAll?.('.yr-bldg-bar') || [])].some((n) => !n.hidden)) return true;
    return !!scope.classList?.contains('calm-menu-open') || all('.calm-menu-open').length > 0;
  }
  let lastAt = false; // the player stood at the board at the last refresh
  function refresh() {
    // not while a window is up (ECON layer or MMO window): the prompt never sits over one, and comes back when it closes;
    // nor while a toast, the calm menu or a HUD card (layers.js hudBusy) has the moment (momentTaken)
    const show = on() && !!client.state && atMarket() && !market.isOpen && !windowOpen() && !momentTaken();
    if (show && prompt.parentNode !== hostEl()) hostEl()?.append(prompt);
    const changed = prompt.hidden === show;
    prompt.hidden = !show;
    if (changed) onPrompt?.(); // the dock card's give-way rule reads it (install.js): decided in the same frame
    invBtn.hidden = !on();
    // the window's buttons follow the player walking to or from the board
    if (market.isOpen && atMarket() !== lastAt) market.render();
    lastAt = atMarket();
  }
  function away(st) {
    const fresh = (st?.soldWhileAway || []).filter((s) => {
      const k = `${s.listingId}|${s.at}|${s.qty}`;
      if (seenAway.has(k)) return false;
      seenAway.add(k);
      return true;
    });
    const t = awayText(fresh);
    if (t) say(t);
  }
  // the market's own toasts: the prompt is hidden in the same call, before the toast is first painted
  function say(t) { toast(t); refresh(); }

  const offs = [
    client.on('state', (st) => { if (st) away(st); refresh(); }),
    // another holder (client.js resetIdentity): the sales it was told of are its own; the prompt follows no state
    client.on('holder', () => { seenAway.clear(); refresh(); }),
    client.on('cfg', () => refresh()),
    client.on('mkt_sold', (s) => say(soldText(s))),
    client.on('result', (res) => {
      if (!res?.ok || !String(res.action?.t || '').startsWith('econ_mkt_')) return;
      const t = marketOkText(res);
      if (t) say(t);
    }),
  ];
  // the first econ_state may have come before this chunk loaded
  if (client.state) away(client.state);
  refresh();

  let acc = 0;
  return {
    market,
    prompt,
    invBtn,
    atMarket,
    open: (tab) => { if (!on()) return false; market.open(tab); refresh(); return true; },
    close: () => { market.close(); refresh(); },
    setSpot(nextSpot) { spot = readSpot(nextSpot); syncPlace(spot); refresh(); },
    refresh,
    update(dt) {
      acc += Number.isFinite(dt) ? dt : 0.016;
      if (acc < 0.25) return;
      acc = 0;
      refresh();
    },
    dispose() {
      syncPlace(null);
      for (const off of offs) { try { off?.(); } catch {} }
      offErrors();
      market.dispose();
      prompt.remove?.();
      invBtn.remove?.();
    },
  };
}
