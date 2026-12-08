// installMarket: the Market window and its entry points (spec 7.1 and 11): a "Market prices" button in the inventory
// (read-only from anywhere), a "Market" prompt while standing at the Joe, and the sale toasts (econ_mkt_sold now,
// soldWhileAway once after hello). Loaded by install.js only in a VITE_ECON_MARKET=1 build, and only once econ_cfg
// says the market is on or read-only. No CSS import here, so node --test can load it.
import { h } from '../ui/util.js';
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

export function installMarket({
  client, layers, inv = null, toast = () => {}, doc = document, win = window, autoFocus = () => true, closePanels = () => {}, setTimer, clearTimer,
  isCompact = null, windowOpen = () => (layers?.count || 0) > 0, onPrompt = null, host = null,
} = {}) {
  const offErrors = addErrorText(marketErrorText);
  const base = createMarket({ client, layers, toast, doc, win, autoFocus, ...(setTimer ? { setTimer } : {}), ...(clearTimer ? { clearTimer } : {}) });
  // opening the window closes the HUD's panels (Settings, Map), as the inventory does: one Esc then closes one layer
  const market = Object.assign(Object.create(base), {
    open(tab) { if (!base.isOpen) closePanels(); return base.open(tab); },
    toggle(tab) { if (base.isOpen) base.close(); else market.open(tab); },
  });
  const seenAway = new Set();
  const on = () => client.active && client.cfg.market !== 'off';

  // ---- inventory: "Market prices" next to the money and Sort
  const invBtn = h('button', 'econ-btn econ-mkt-open', 'Market prices');
  invBtn.type = 'button';
  invBtn.addEventListener('click', () => { if (on()) market.open(client.state?.atJoe ? null : 'buy'); });
  const invFoot = inv?.el?.querySelector?.('.econ-foot');
  if (invFoot) {
    const sort = invFoot.querySelector('.econ-sort');
    if (sort) invFoot.insertBefore(invBtn, sort); else invFoot.append(invBtn);
  }

  // ---- inventory: the Market board beside Joe's section (bookstore counter, campus store), only at the Joe
  const joeRow = h('div', 'econ-mkt-joe');
  joeRow.hidden = true;
  const joeText = h('span', 'econ-mkt-joe-t');
  joeText.append(h('strong', '', 'Market board'), h('small', '', 'Buy from and sell to other students'));
  const joeBtn = h('button', 'econ-btn econ-mkt-joe-btn', 'Market');
  joeBtn.type = 'button';
  joeBtn.addEventListener('click', () => { if (on()) market.open(); });
  joeRow.append(joeText, joeBtn);
  const joeEl = inv?.el?.querySelector?.('.econ-joe');
  if (joeEl?.parentNode) joeEl.parentNode.insertBefore(joeRow, joeEl.nextSibling);

  // ---- the prompt at the Joe: in the ECON column under the study-tasks card (host: dock.js .econ-col; econ.css places
  // the column), so the two never meet; where there is no card, it stands at the card's place alone
  const prompt = h('div', 'econ-mkt-prompt');
  prompt.hidden = true;
  prompt.setAttribute('role', 'region');
  prompt.setAttribute('aria-label', 'Market board');
  const pText = h('span', 'econ-mkt-prompt-t');
  pText.append(h('strong', '', 'Market board'), h('small', '', 'Buy and sell Skill Books and clothing'));
  const pBtn = h('button', 'econ-btn econ-mkt-prompt-btn', 'Market');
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
  function refresh() {
    // not while a window is up (ECON layer or MMO window): the prompt never sits over one, and comes back when it closes;
    // nor while a toast, the calm menu or a HUD card (layers.js hudBusy) has the moment (momentTaken)
    const show = on() && !!client.state?.atJoe && !market.isOpen && !windowOpen() && !momentTaken();
    if (show && prompt.parentNode !== hostEl()) hostEl()?.append(prompt);
    const changed = prompt.hidden === show;
    prompt.hidden = !show;
    if (changed) onPrompt?.(); // the dock card's give-way rule reads it (install.js): decided in the same frame
    invBtn.hidden = !on();
    joeRow.hidden = !(on() && client.state?.atJoe);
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
    joeRow,
    open: (tab) => { if (!on()) return false; market.open(tab); refresh(); return true; },
    close: () => { market.close(); refresh(); },
    refresh,
    update(dt) {
      acc += Number.isFinite(dt) ? dt : 0.016;
      if (acc < 0.25) return;
      acc = 0;
      refresh();
    },
    dispose() {
      for (const off of offs) { try { off?.(); } catch {} }
      offErrors();
      market.dispose();
      prompt.remove?.();
      invBtn.remove?.();
      joeRow.remove?.();
    },
  };
}
