// The Christmas stall window (docs/designs/wardrobe-christmas.md sections 2, 3, 5, 7 and 14): lists the season's
// seven clothing pieces for Wolf Bucks, shows the time left from the server's clock, guides the player to the stall
// when away, and asks once before sending econ_wd_buy. No CSS import here, so node --test can load it.
import { h, cssHex } from '../ui/util.js';
import { slotCount, SLOTS_PER_PAGE } from '../../shared/econ.js';
import { SEASON_SHOP, WEAR_SLOT_LABEL, seasonRack, saleLeftText } from '../../shared/econ-season.js';
import { iconFor, WAIT_TEXT, NO_STATE_TEXT } from '../econ/inventory.js';
import { itemInfo } from '../econ/model.js';
import { fillMoney, money, moneyName } from '../econ/money.js';

export const SHOP_ID = 'wd-shop';
export const BUY_ID = 'wd-buy';
export const REFRESH_MS = 30_000;
export const CLOSED_TEXT = 'The stall is closed. Pieces you own are yours to keep.';
const OFFLINE_TEXT = 'Not connected to the campus server right now.';
const SHOP_TITLE = SEASON_SHOP.name || 'Christmas stall';

/** Free Bag slots for a state: slotCount(state.pages) minus items with place 'bag' (unusable pages counts as one). */
export function freeBagSlots(state) {
  const total = slotCount(state?.pages) || SLOTS_PER_PAGE;
  let used = 0;
  for (const it of Array.isArray(state?.items) ? state.items : []) {
    if (it && it.place === 'bag') used++;
  }
  return Math.max(0, total - used);
}

function wholeBalance(state) {
  const n = Number(state?.silver);
  return Number.isFinite(n) ? Math.floor(n) : 0;
}

export function createSeasonShop({
  client,
  layers,
  toast = () => {},
  sale = null,
  atStall = () => !!client?.state?.atJoe,
  stallLabel = () => SEASON_SHOP.places?.[0]?.label || 'the Joe bookstore counter',
  guideToStall = () => {},
  autoFocus = () => true,
  doc = globalThis.document,
  win = globalThis.window,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  rack = seasonRack,
} = {}) {
  void win; // Esc is handled by the layer stack

  let opened = false;
  let refreshTimer = null;
  let leftEl = null;

  function mk(tag, cls, text) {
    if (!doc || doc === globalThis.document) return h(tag, cls, text);
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function readSale() {
    let raw = null;
    if (typeof sale === 'function') {
      raw = sale();
    } else {
      const w = client?.cfg?.wardrobe;
      if (w) {
        const now = Date.now() + (Number(w.skewMs) || 0);
        raw = { on: true, open: w.sale === true && now < w.endsAt, endsAt: w.endsAt, now };
      }
    }
    if (!raw || typeof raw !== 'object') return { on: false, open: false, endsAt: SEASON_SHOP.endsAt, now: NaN };
    const endsAt = Number.isFinite(Number(raw.endsAt)) ? Number(raw.endsAt) : SEASON_SHOP.endsAt;
    const now = Number.isFinite(Number(raw.now)) ? Number(raw.now) : NaN;
    const on = raw.on === true;
    const open = on && raw.open === true && Number.isFinite(now) && now < endsAt;
    return { on, open, endsAt, now };
  }

  function pieceVisual(piece) {
    const info = itemInfo(piece.id);
    const name = typeof piece.name === 'string' && piece.name ? piece.name : info.name;
    const wearSlot = piece.wearSlot || info.wearSlot || '';
    const color = info.category === 'wear'
      ? info.color
      : (typeof piece.color === 'number' ? cssHex(piece.color) : info.color);
    const iconSvg = iconFor(info.category === 'wear' ? info : { category: 'wear', wearSlot });
    const slotLabel = WEAR_SLOT_LABEL[wearSlot] || wearSlot;
    return { name, wearSlot, color, iconSvg, slotLabel };
  }

  /**
   * The single highest-priority reason a piece cannot be bought right now, or null.
   * Priority: not at stall -> Bag full -> balance below price. (Busy disables without a reason text.)
   */
  function buyReason(piece, st) {
    if (!atStall?.()) return 'Walk to the stall';
    if (freeBagSlots(st) <= 0) return 'Bag is full';
    if (wholeBalance(st) < piece.seasonPrice) return `Not enough ${moneyName}`;
    return null;
  }

  // ---- frame
  const el = mk('section', 'mmo-win wd-shop');
  el.setAttribute('data-win', SHOP_ID);
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', SHOP_TITLE);

  const head = mk('header', 'mmo-win-head wd-shop-head');
  const title = mk('h2', 'mmo-win-title wd-shop-title', SHOP_TITLE);
  const closeBtn = mk('button', 'mmo-x', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', `Close ${SHOP_TITLE}`);
  closeBtn.addEventListener('click', () => close());
  head.append(title, closeBtn);

  const body = mk('div', 'mmo-win-body wd-shop-body allow-scroll');
  el.append(head, body);

  // ---- countdown refresh timer (every 30 s while open)
  function stopRefresh() {
    if (refreshTimer != null) {
      clearTimer(refreshTimer);
      refreshTimer = null;
    }
  }

  function formatCountdown(s) {
    const left = saleLeftText(s.now, s.endsAt);
    return left ? `Sale ends in ${left}` : '';
  }

  function scheduleRefresh() {
    if (refreshTimer != null || !opened) return;
    refreshTimer = setTimer(() => {
      refreshTimer = null;
      if (!opened) return;
      const s = readSale();
      if (!s.on) { close(); return; }
      if (!s.open) {
        layers.close(BUY_ID);
        render();
        return;
      }
      if (leftEl) leftEl.textContent = formatCountdown(s);
      scheduleRefresh();
    }, REFRESH_MS);
    refreshTimer?.unref?.();
  }

  // ---- buy confirmation dialog (on the layer stack)
  function confirmBuy(piece) {
    const kind = piece.id;
    const { name } = pieceVisual(piece);
    const price = piece.seasonPrice;
    const priceText = money(price);

    const d = mk('section', 'mmo-win econ-confirm wd-confirm');
    d.setAttribute('data-win', BUY_ID);
    d.setAttribute('role', 'alertdialog');
    d.setAttribute('aria-label', 'Buy');

    const hd = mk('header', 'mmo-win-head');
    hd.append(mk('h2', 'mmo-win-title', 'Buy'));

    const bd = mk('div', 'mmo-win-body');
    bd.append(mk('p', 'mmo-p econ-confirm-text', `Buy ${name} for ${priceText}? It goes to your Bag. There is no refund.`));

    const acts = mk('div', 'econ-confirm-acts');
    const cancel = mk('button', 'econ-btn econ-cancel', 'Cancel');
    const ok = mk('button', 'econ-btn econ-ok', `Buy for ${priceText}`);
    cancel.type = ok.type = 'button';

    let acted = false;
    cancel.addEventListener('click', () => layers.close(BUY_ID));
    ok.addEventListener('click', () => {
      if (acted) return;
      acted = true;
      layers.close(BUY_ID);
      const s = readSale();
      if (!s.on) { close(); return; }
      if (!s.open) { render(); return; }
      const st = client?.state;
      if (!st) return;
      if (buyReason(piece, st)) return;
      if (!client.canAct) {
        toast(OFFLINE_TEXT);
        return;
      }
      const key = 'wd:' + kind;
      const req = client.wdBuy(kind);
      if (req == null && client.isBusy?.(key)) toast(WAIT_TEXT);
    });

    acts.append(cancel, ok);
    bd.append(acts);
    d.append(hd, bd);
    layers.open(d, BUY_ID);
    if (autoFocus()) ok.focus?.();
    return d;
  }

  // ---- render
  function render() {
    if (!opened) return;
    leftEl = null;
    const s = readSale();
    const st = client?.state;

    if (!st) {
      layers.close(BUY_ID);
      body.replaceChildren(mk('p', 'econ-empty wd-empty', NO_STATE_TEXT));
      if (s.open) scheduleRefresh();
      else stopRefresh();
      return;
    }

    const rawPieces = typeof rack === 'function' ? rack() : [];
    const pieces = Array.isArray(rawPieces) ? rawPieces : [];

    if (!s.open) {
      layers.close(BUY_ID);
      stopRefresh();
      const closed = mk('p', 'wd-closed', CLOSED_TEXT);
      const list = mk('ul', 'wd-list is-closed');
      for (const piece of pieces) {
        const { name, color, iconSvg, slotLabel } = pieceVisual(piece);
        const li = mk('li', 'wd-row is-closed');
        li.setAttribute('data-wd-kind', piece.id);
        li.style.setProperty('--econ-c', color);

        const ico = mk('span', 'econ-ico wd-row-ico');
        ico.style.setProperty('--econ-c', color);
        ico.innerHTML = iconSvg;

        const infoEl = mk('div', 'wd-info');
        infoEl.append(mk('strong', 'wd-row-name', name));
        if (slotLabel) infoEl.append(mk('small', 'wd-row-slot', slotLabel));

        li.append(ico, infoEl);
        list.append(li);
      }
      body.replaceChildren(closed, list);
      return;
    }

    // Open sale: header (Wolf Bucks + countdown), optional away notice, seven rows
    const meta = mk('div', 'wd-meta');
    const silverEl = mk('span', 'econ-silver wd-silver');
    fillMoney(silverEl, st.silver, { label: `You have ${money(st.silver)}` });
    leftEl = mk('span', 'wd-left', formatCountdown(s));
    meta.append(silverEl, leftEl);

    const nodes = [meta];

    if (!atStall?.()) {
      const placeLabel = (typeof stallLabel === 'function' ? stallLabel() : stallLabel) || SEASON_SHOP.places?.[0]?.label || 'the Joe bookstore counter';
      const away = mk('div', 'wd-away');
      away.append(mk('p', 'wd-away-text', `The stall is at ${placeLabel}. Walk there to buy.`));
      const showBtn = mk('button', 'econ-btn wd-show', 'Show me');
      showBtn.type = 'button';
      showBtn.addEventListener('click', () => {
        guideToStall?.();
        close();
      });
      away.append(showBtn);
      nodes.push(away);
    }

    const list = mk('ul', 'wd-list');
    for (const piece of pieces) {
      const { name, color, iconSvg, slotLabel } = pieceVisual(piece);
      const priceText = money(piece.seasonPrice);
      const reason = buyReason(piece, st);
      const busy = !!client?.isBusy?.('wd:' + piece.id);
      const disabled = !!reason || busy;

      const li = mk('li', 'wd-row' + (disabled ? ' is-disabled' : ''));
      li.setAttribute('data-wd-kind', piece.id);
      li.style.setProperty('--econ-c', color);

      const ico = mk('span', 'econ-ico wd-row-ico');
      ico.style.setProperty('--econ-c', color);
      ico.innerHTML = iconSvg;

      const infoEl = mk('div', 'wd-info');
      infoEl.append(mk('strong', 'wd-row-name', name));
      if (slotLabel) infoEl.append(mk('small', 'wd-row-slot', slotLabel));
      if (reason) infoEl.append(mk('small', 'wd-why', reason));

      const act = mk('div', 'wd-act');
      act.append(mk('span', 'wd-price', priceText));
      const buyBtn = mk('button', 'econ-btn wd-buy', 'Buy');
      buyBtn.type = 'button';
      buyBtn.disabled = disabled;
      buyBtn.setAttribute('aria-label', reason ? `Buy ${name} for ${priceText} (${reason})` : `Buy ${name} for ${priceText}`);
      buyBtn.addEventListener('click', () => {
        if (buyBtn.disabled) return;
        const cur = readSale();
        if (!cur.on) { close(); return; }
        if (!cur.open) { render(); return; }
        confirmBuy(piece);
      });
      act.append(buyBtn);

      li.append(ico, infoEl, act);
      list.append(li);
    }
    nodes.push(list);

    body.replaceChildren(...nodes);
    scheduleRefresh();
  }

  // ---- lifecycle & client events
  function onStackClose() {
    opened = false;
    leftEl = null;
    stopRefresh();
    layers.close(BUY_ID);
  }

  function open() {
    if (opened || layers.blocked) return;
    const s = readSale();
    if (!s.on) return;
    opened = true;
    const ok = layers.open(el, SHOP_ID, onStackClose);
    if (ok === false) {
      if (opened) onStackClose();
      return;
    }
    render();
    if (autoFocus()) closeBtn.focus?.();
  }

  function close() {
    if (!opened) return;
    layers.close(SHOP_ID);
    if (opened) onStackClose();
  }

  function onHolder() {
    layers.close(BUY_ID);
    if (opened) render();
  }

  function onCfg() {
    if (!opened) return;
    const s = readSale();
    if (!s.on) { close(); return; }
    if (!s.open) layers.close(BUY_ID);
    render();
  }

  const offs = typeof client?.on === 'function' ? [
    client.on('state', () => { if (opened) render(); }),
    client.on('cfg', onCfg),
    client.on('pending', () => { if (opened) render(); }),
    client.on('holder', onHolder),
  ] : [];

  function dispose() {
    close();
    stopRefresh();
    layers.close(BUY_ID);
    for (const off of offs.splice(0)) {
      try { off?.(); } catch {}
    }
  }

  return {
    el,
    open,
    close,
    render,
    get isOpen() { return opened; },
    onHolder,
    dispose,
  };
}
