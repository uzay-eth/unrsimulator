// Sierra Bites Food Truck window — Chef Mateo's menu with timed, non-stacking food buffs
// (docs/designs/quad-attractions.md section 3.3). No CSS import here, so node --test can load it.
import { FOOD_MENU } from '../../shared/quadfun.js';
import { foodIconSvg } from './icons.js';
import { SPEND_WITH_ACCOUNT } from '../playfirst/copy.js';

export const TRUCK_WIN_ID = 'qf-truck';

const OFFLINE_TEXT = 'Not connected to the campus server right now.';

function mk(doc, tag, cls, text) {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function setHidden(el, on) {
  el.hidden = !!on;
  if (on) el.setAttribute('hidden', '');
  else el.removeAttribute('hidden');
}

function wb(n) {
  const v = Number.isFinite(Number(n)) ? Math.trunc(Number(n)) : 0;
  return `${String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')} WB`;
}

/** 600000 -> "10 min" */
function fmtDur(ms) {
  const m = Math.max(1, Math.round(Number(ms) / 60000));
  return `${m} min`;
}

/** ms left -> "MM:SS" */
function fmtCountdown(ms) {
  const s = Math.max(0, Math.ceil(Number(ms) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function silverOf(econClient, client) {
  const n = Number(econClient?.state?.silver ?? client?.silver);
  return Number.isFinite(n) ? Math.floor(n) : 0;
}

function foodErrorText(res, item) {
  const code = res?.code || '';
  if (code === 'visitor') return SPEND_WITH_ACCOUNT; // PLAY_FIRST: a visitor keeps Wolf Bucks, an account spends them
  if (code === 'quadfun_off' || code === 'disabled') return 'The food truck is closed right now.';
  if (code === 'offline') return OFFLINE_TEXT;
  if (code === 'not_enough_silver') return `Need ${item.price} WB for ${item.name}.`;
  if (code === 'not_at_place') return 'Walk closer to the Sierra Bites truck on the Quad first.';
  if (code === 'rate') return 'Give Chef Mateo a moment and order again.';
  return 'The campus server did not answer just now.';
}

/**
 * { client, econClient, layers, toast, doc, win }.
 * -> { open, close, isOpen, render, dispose }.
 */
export function createTruckUi({
  client,
  econClient = null,
  layers,
  toast = () => {},
  doc = globalThis.document,
  win = globalThis.window,
} = {}) {
  let opened = false;
  const busyItems = new Set();

  const el = mk(doc, 'section', 'mmo-win qf-win qf-truck-win');
  el.setAttribute('data-win', TRUCK_WIN_ID);
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Sierra Bites Food Truck');

  const head = mk(doc, 'header', 'mmo-win-head qf-head');
  const titleBox = mk(doc, 'div', 'qf-title-box');
  const title = mk(doc, 'h2', 'mmo-win-title qf-title', 'Sierra Bites Food Truck');
  const subtitle = mk(doc, 'span', 'qf-subtitle', 'Chef Mateo · The Quad');
  titleBox.append(title, subtitle);
  const closeBtn = mk(doc, 'button', 'mmo-x qf-x', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close Sierra Bites Food Truck');
  closeBtn.addEventListener('click', () => close());
  head.append(titleBox, closeBtn);

  const body = mk(doc, 'div', 'mmo-win-body qf-body allow-scroll');
  el.append(head, body);

  function say(text) { if (text) { try { toast(text); } catch { /* ignore */ } } }

  function activeBuff(item, nowMs) {
    const buffs = Array.isArray(client?.state?.buffs) ? client.state.buffs : [];
    const row = buffs.find((b) => b && b.id === item.buffId);
    const exp = Number(row?.expiresAt);
    return Number.isFinite(exp) && exp > nowMs ? exp : 0;
  }

  const currentNow = () => (typeof client?.syncedNow === 'function' ? client.syncedNow() : Date.now());

  function paintMenu() {
    const nowMs = currentNow();
    const silver = silverOf(econClient, client);
    const online = client?.cfg?.on !== false && client?.state?.ok !== false;
    const list = mk(doc, 'ul', 'qf-menu');
    list.setAttribute('data-qf-menu', '');
    for (const item of FOOD_MENU) {
      const li = mk(doc, 'li', 'qf-food-card');
      li.setAttribute('data-qf-food', item.id);
      const ico = mk(doc, 'span', 'qf-food-ico');
      ico.innerHTML = foodIconSvg(item.id);
      ico.setAttribute('aria-hidden', 'true');
      if (item.color) ico.style.setProperty('--qf-food-c', String(item.color));
      const meta = mk(doc, 'div', 'qf-food-meta');
      meta.append(mk(doc, 'strong', 'qf-food-name', item.name));
      meta.append(mk(doc, 'p', 'qf-food-blurb', item.blurb || item.effect));
      const buffLabel = item.shortLabel || item.label || item.buffLabel || item.buffId;
      const effectLine = mk(doc, 'p', 'qf-food-effect');
      effectLine.append(mk(doc, 'strong', 'qf-food-buff', buffLabel));
      effectLine.append(doc.createTextNode?.(` · ${fmtDur(item.durationMs)}`) || mk(doc, 'span', '', ` · ${fmtDur(item.durationMs)}`));
      meta.append(effectLine);
      const exp = activeBuff(item, nowMs);
      const badge = mk(doc, 'span', 'qf-food-active', exp ? `Active · ${fmtCountdown(exp - nowMs)}` : '');
      badge.setAttribute('data-qf-food-active', String(item.buffId));
      setHidden(badge, !exp);
      meta.append(badge);
      const price = Number(item.price) || 0;
      let label = `Order · ${price} WB`;
      let disabled = !online || busyItems.has(item.id);
      if (exp) label = `Refresh · ${price} WB`;
      if (online && silver < price && !disabled) { label = `Need ${price} WB`; disabled = true; }
      const btn = mk(doc, 'button', 'qf-btn qf-food-order', label);
      btn.type = 'button';
      btn.setAttribute('data-qf-order', item.id);
      btn.disabled = disabled;
      if (!online) btn.setAttribute('title', client?.cfg?.on === false ? 'The food truck is closed right now.' : OFFLINE_TEXT);
      else if (silver < price && !busyItems.has(item.id)) btn.setAttribute('title', `Need ${price} WB — you have ${wb(silver)}.`);
      btn.addEventListener('click', () => { order(item); });
      li.append(ico, meta, btn);
      list.append(li);
    }
    return list;
  }

  function paintIntro() {
    const wrap = mk(doc, 'div', 'qf-truck-intro');
    wrap.append(mk(doc, 'p', 'qf-truck-hello',
      'Chef Mateo: “Cold out there, Reno! Warm up with something from the truck.”'));
    const silver = silverOf(econClient, client);
    const wbEl = mk(doc, 'span', 'qf-wb', wb(silver));
    wbEl.setAttribute('data-qf-wb', '');
    wbEl.setAttribute('aria-label', `${silver} Wolf Bucks`);
    wrap.append(wbEl);
    wrap.append(mk(doc, 'p', 'qf-note',
      'Buffs do not stack past one of each and never grant Wolf Bucks. Re-ordering refreshes the timer.'));
    return wrap;
  }

  function render() {
    body.replaceChildren();
    body.append(paintIntro(), paintMenu());
  }

  /** Live MM:SS badges without rebuilding the menu. */
  function renderClocks() {
    const nowMs = currentNow();
    for (const item of FOOD_MENU) {
      const badge = body.querySelector?.(`[data-qf-food-active="${item.buffId}"]`);
      if (!badge) continue;
      const exp = activeBuff(item, nowMs);
      if (exp) {
        setHidden(badge, false);
        badge.textContent = `Active · ${fmtCountdown(exp - nowMs)}`;
      } else {
        setHidden(badge, true);
      }
    }
  }

  async function order(item) {
    if (busyItems.has(item.id)) return;
    if (client?.cfg?.on === false || client?.state?.ok === false) { render(); return; }
    const silver = silverOf(econClient, client);
    if (silver < Number(item.price)) { render(); return; }
    busyItems.add(item.id);
    render();
    let res = null;
    try {
      res = await client?.buyFood?.(item.id);
    } catch {
      res = { ok: false, code: 'offline' };
    }
    busyItems.delete(item.id);
    if (!res?.ok) say(foodErrorText(res, item));
    render();
  }

  function open() {
    if (layers?.blocked) return false;
    if (opened) { render(); return true; }
    opened = true;
    const ok = layers?.open?.(el, TRUCK_WIN_ID, () => { opened = false; });
    if (ok === false) { opened = false; return false; }
    render();
    return true;
  }

  function close() {
    if (!opened) return;
    layers?.close?.(TRUCK_WIN_ID);
    opened = false;
  }

  function isOpen() { return opened; }

  function onResult(res) {
    if (res?.action === 'food' && res?.ok === false && busyItems.size === 0) {
      const item = FOOD_MENU.find((f) => f.buffId === res?.buff?.id || f.id === res?.buff?.itemId) || null;
      say(foodErrorText(res, item || { price: 0, name: 'that' }));
    }
    render();
  }

  const offs = [];
  if (client?.on) {
    offs.push(client.on('cfg', () => {
      if (client?.cfg?.on === false) close();
      render();
    }));
    offs.push(client.on('state', () => render()));
    offs.push(client.on('result', onResult));
  }
  if (econClient?.on) offs.push(econClient.on('state', () => render()));

  // Live countdowns in a real browser; under node --test win has no setInterval and render() drives the badges.
  const timer = typeof win?.setInterval === 'function' ? win.setInterval(() => { renderClocks(); }, 1000) : null;

  render();

  return {
    el,
    open,
    close,
    isOpen,
    render,
    renderClocks,
    dispose() {
      if (timer != null && typeof win?.clearInterval === 'function') win.clearInterval(timer);
      for (const off of offs) { try { off?.(); } catch { /* ignore */ } }
      offs.length = 0;
      close();
      el.remove?.();
    },
  };
}
