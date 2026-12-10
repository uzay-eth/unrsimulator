// Juno the street busker: the tip/dance/music modal plus a compact floating proximity pill that lets
// players mute, set volume, dance, or tip WITHOUT opening the panel
// (docs/designs/quad-attractions.md section 3.4). No CSS import here, so node --test can load it.
import {
  BUSKER_TIP_PRESETS, BUSKER_TIP_MIN, BUSKER_TIP_MAX, BUSKER_TIP_DAILY_CAP,
  BUSKER_MUSIC_RADIUS_M, validTipAmount,
} from '../../shared/quadfun.js';
import { attractionIconSvg } from './icons.js';
import { SPEND_WITH_ACCOUNT } from '../playfirst/copy.js';

export const BUSKER_WIN_ID = 'qf-busker';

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

function silverOf(econClient, client) {
  const n = Number(econClient?.state?.silver ?? client?.silver);
  return Number.isFinite(n) ? Math.floor(n) : 0;
}

function tipErrorText(res) {
  const code = res?.code || '';
  if (code === 'visitor') return SPEND_WITH_ACCOUNT; // PLAY_FIRST: a visitor keeps Wolf Bucks, an account spends them
  if (code === 'quadfun_off' || code === 'disabled') return 'Juno is not playing right now.';
  if (code === 'offline') return OFFLINE_TEXT;
  if (code === 'not_enough_silver') return 'Not enough Wolf Bucks for that tip.';
  if (code === 'tip_cap' || code === 'daily_cap' || code === 'cap') return 'Daily tip limit reached — see you tomorrow!';
  if (code === 'not_at_place') return 'Walk closer to Juno on the Quad to tip.';
  if (code === 'rate') return 'Wait a moment before tipping again.';
  if (code === 'bad_amount') return `Tips are ${BUSKER_TIP_MIN}–${BUSKER_TIP_MAX} WB.`;
  return 'The campus server did not answer just now.';
}

/**
 * { client, econClient, audio, layers, toast, onDance, doc, win }.
 * audio: { isMuted(), getVolume(), setMuted(b), setVolume(v) } — may be null.
 * -> { open, close, isOpen, render, updateProximity, dispose }.
 */
export function createBuskerUi({
  client,
  econClient = null,
  audio = null,
  layers,
  toast = () => {},
  onDance = null,
  doc = globalThis.document,
  win = globalThis.window,
} = {}) {
  let opened = false;
  let distM = null;
  let tipping = false;

  // ---------- modal ----------
  const el = mk(doc, 'section', 'mmo-win qf-win qf-busker-win');
  el.setAttribute('data-win', BUSKER_WIN_ID);
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Street Busker Juno');

  const head = mk(doc, 'header', 'mmo-win-head qf-head');
  const titleBox = mk(doc, 'div', 'qf-title-box');
  const title = mk(doc, 'h2', 'mmo-win-title qf-title', 'Juno');
  const subtitle = mk(doc, 'span', 'qf-subtitle', 'Street Busker · The Quad');
  titleBox.append(title, subtitle);
  const closeBtn = mk(doc, 'button', 'mmo-x qf-x', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close Juno\'s panel');
  closeBtn.addEventListener('click', () => close());
  head.append(titleBox, closeBtn);

  const body = mk(doc, 'div', 'mmo-win-body qf-body allow-scroll');
  el.append(head, body);

  // ---------- floating proximity pill ----------
  const pill = mk(doc, 'div', 'qf-busker-pill');
  pill.setAttribute('data-qf-busker-pill', '');
  pill.setAttribute('role', 'group');
  pill.setAttribute('aria-label', 'Juno the busker is nearby');
  setHidden(pill, true);

  const pillIco = mk(doc, 'span', 'qf-busker-pill-ico');
  pillIco.innerHTML = attractionIconSvg('music');
  pillIco.setAttribute('aria-hidden', 'true');
  const pillName = mk(doc, 'span', 'qf-busker-pill-name', 'Juno');
  const pillMute = mk(doc, 'button', 'qf-pill-btn', 'Mute');
  pillMute.type = 'button';
  pillMute.setAttribute('data-qf-pill-mute', '');
  pillMute.setAttribute('aria-label', 'Mute busker music');
  const pillVol = mk(doc, 'input', 'qf-pill-vol');
  pillVol.type = 'range';
  pillVol.min = '0';
  pillVol.max = '100';
  pillVol.setAttribute('data-qf-pill-vol', '');
  pillVol.setAttribute('aria-label', 'Busker music volume');
  const pillDance = mk(doc, 'button', 'qf-pill-btn', 'Dance');
  pillDance.type = 'button';
  pillDance.setAttribute('data-qf-pill-dance', '');
  const pillTip = mk(doc, 'button', 'qf-pill-btn qf-pill-btn-gold', 'Tip');
  pillTip.type = 'button';
  pillTip.setAttribute('data-qf-pill-tip', '');
  pill.append(pillIco, pillName, pillMute, pillVol, pillDance, pillTip);

  function say(text) { if (text) { try { toast(text); } catch { /* ignore */ } } }

  function state() { return client?.state || {}; }

  function board() {
    const b = state().board;
    return Array.isArray(b) ? b : [];
  }

  function dancers() {
    const d = state().dance?.dancers;
    return Array.isArray(d) ? d.length : 0;
  }

  function tipCap() {
    const c = Number(state().tipDailyCap);
    return Number.isFinite(c) && c > 0 ? c : BUSKER_TIP_DAILY_CAP;
  }

  function tipped() {
    const n = Number(state().tippedToday);
    return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
  }

  function isMuted() { try { return !!audio?.isMuted?.(); } catch { return false; } }

  function paintPill() {
    const d = distM == null ? NaN : Number(distM);
    const near = Number.isFinite(d) && d <= BUSKER_MUSIC_RADIUS_M;
    setHidden(pill, !near || opened);
    const muted = isMuted();
    pillMute.textContent = muted ? 'Unmute' : 'Mute';
    pillMute.setAttribute('aria-label', muted ? 'Unmute busker music' : 'Mute busker music');
    pillMute.setAttribute('data-muted', muted ? '1' : '0');
    let v = 70;
    try { v = Math.round((Number(audio?.getVolume?.()) || 0) * 100); } catch { /* ignore */ }
    pillVol.value = String(v);
  }

  function paintMusicRow() {
    const sec = mk(doc, 'section', 'qf-busker-music');
    sec.setAttribute('data-qf-busker-music', '');
    sec.append(mk(doc, 'h3', 'qf-h', 'Busker Music'));
    const row = mk(doc, 'div', 'qf-music-row');
    const muted = isMuted();
    const muteBtn = mk(doc, 'button', 'qf-btn qf-mute', muted ? 'Unmute' : 'Mute');
    muteBtn.type = 'button';
    muteBtn.setAttribute('data-qf-mute', '');
    muteBtn.setAttribute('aria-label', muted ? 'Unmute busker music' : 'Mute busker music');
    muteBtn.addEventListener('click', () => {
      try { audio?.setMuted?.(!isMuted()); } catch (e) { console.error('[quadfun]', e); }
      render();
    });
    let v = 70;
    try { v = Math.round((Number(audio?.getVolume?.()) || 0) * 100); } catch { /* ignore */ }
    const vol = mk(doc, 'input', 'qf-vol');
    vol.type = 'range';
    vol.min = '0';
    vol.max = '100';
    vol.value = String(v);
    vol.setAttribute('data-qf-vol', '');
    vol.setAttribute('aria-label', 'Busker music volume');
    vol.addEventListener('input', () => {
      const n = Number(vol.value);
      try { audio?.setVolume?.(Math.max(0, Math.min(1, n / 100))); } catch (e) { console.error('[quadfun]', e); }
      paintPill();
    });
    const label = mk(doc, 'span', 'qf-vol-label', `${v}%`);
    label.setAttribute('data-qf-vol-label', '');
    vol.addEventListener('change', () => { label.textContent = `${Number(vol.value)}%`; });
    row.append(muteBtn, vol, label);
    sec.append(row);
    return sec;
  }

  function paintTips() {
    const sec = mk(doc, 'section', 'qf-busker-tips');
    sec.setAttribute('data-qf-busker-tips', '');
    sec.append(mk(doc, 'h3', 'qf-h', 'Tip Juno'));
    const silver = silverOf(econClient, client);
    const wbEl = mk(doc, 'span', 'qf-wb', wb(silver));
    wbEl.setAttribute('data-qf-wb', '');
    wbEl.setAttribute('aria-label', `${silver} Wolf Bucks`);
    const prog = mk(doc, 'span', 'qf-tipped', `Tipped today: ${tipped()} / ${tipCap()} WB`);
    prog.setAttribute('data-qf-tipped', '');
    sec.append(wbEl, prog);
    sec.append(mk(doc, 'p', 'qf-note', 'Pure campus tip — supports live Quad music!'));
    const row = mk(doc, 'div', 'qf-tip-row');
    const online = client?.cfg?.on !== false && client?.state?.ok !== false;
    const capReached = tipped() >= tipCap();
    for (const amt of BUSKER_TIP_PRESETS) {
      const b = mk(doc, 'button', 'qf-btn qf-tip', `${amt} WB`);
      b.type = 'button';
      b.setAttribute('data-qf-tip', String(amt));
      b.disabled = !online || tipping || capReached || silver < amt;
      b.addEventListener('click', () => { tip(amt); });
      row.append(b);
    }
    const custom = mk(doc, 'input', 'qf-tip-custom');
    custom.type = 'number';
    custom.min = String(BUSKER_TIP_MIN);
    custom.max = String(BUSKER_TIP_MAX);
    custom.placeholder = `${BUSKER_TIP_MIN}–${BUSKER_TIP_MAX} WB`;
    custom.setAttribute('data-qf-tip-custom', '');
    custom.setAttribute('aria-label', `Custom tip amount, ${BUSKER_TIP_MIN} to ${BUSKER_TIP_MAX} Wolf Bucks`);
    custom.disabled = !online || tipping || capReached;
    const go = mk(doc, 'button', 'qf-btn qf-tip-go', 'Tip');
    go.type = 'button';
    go.setAttribute('data-qf-tip-go', '');
    go.disabled = !online || tipping || capReached;
    go.addEventListener('click', () => { tip(Number(custom.value)); });
    row.append(custom, go);
    sec.append(row);
    const status = mk(doc, 'p', 'qf-status', '');
    status.setAttribute('data-qf-tip-status', '');
    status.setAttribute('aria-live', 'polite');
    if (!online) status.textContent = client?.cfg?.on === false ? 'Juno is not playing right now.' : OFFLINE_TEXT;
    else if (capReached) status.textContent = 'Daily tip limit reached — see you tomorrow!';
    sec.append(status);
    return sec;
  }

  function paintDance() {
    const sec = mk(doc, 'section', 'qf-busker-dance');
    sec.setAttribute('data-qf-busker-dance', '');
    const n = dancers();
    const btn = mk(doc, 'button', 'qf-btn qf-btn-gold qf-dance', 'Dance with Juno!');
    btn.type = 'button';
    btn.setAttribute('data-qf-dance', '');
    const count = mk(doc, 'span', 'qf-dance-count', n > 0 ? `${n} dancing` : '');
    count.setAttribute('data-qf-dance-count', '');
    setHidden(count, n <= 0);
    btn.append(count);
    btn.addEventListener('click', () => {
      try { onDance?.(); } catch (e) { console.error('[quadfun]', e); }
    });
    sec.append(btn);
    return sec;
  }

  function paintBoard() {
    const sec = mk(doc, 'section', 'qf-busker-board');
    sec.setAttribute('data-qf-board-sec', '');
    sec.append(mk(doc, 'h3', 'qf-h', 'Today\'s Top Tips'));
    const rows = board().slice(0, 5);
    if (!rows.length) {
      const empty = mk(doc, 'p', 'qf-note qf-board-empty', 'Be the first to tip Juno today!');
      empty.setAttribute('data-qf-board-empty', '');
      sec.append(empty);
    } else {
      const ol = mk(doc, 'ol', 'qf-board');
      ol.setAttribute('data-qf-board', '');
      for (const r of rows) {
        const li = mk(doc, 'li', 'qf-board-row', `${r.rank}. ${r.name} — ${wb(r.total)}`);
        li.setAttribute('data-qf-board-row', String(r.rank));
        ol.append(li);
      }
      sec.append(ol);
    }
    return sec;
  }

  function render() {
    body.replaceChildren();
    body.append(
      mk(doc, 'p', 'qf-busker-hello', 'Juno: “Hey, hey! Tip if the tune is stuck in your head.”'),
      paintTips(),
      paintDance(),
      paintBoard(),
      paintMusicRow(),
    );
    paintPill();
  }

  async function tip(amount) {
    if (tipping) return;
    const status = () => body.querySelector?.('[data-qf-tip-status]');
    const online = client?.cfg?.on !== false && client?.state?.ok !== false;
    if (!online) { say(client?.cfg?.on === false ? 'Juno is not playing right now.' : OFFLINE_TEXT); return; }
    if (tipped() >= tipCap()) { if (status()) status().textContent = 'Daily tip limit reached — see you tomorrow!'; return; }
    if (!validTipAmount(amount)) {
      if (status()) status().textContent = `Tips are ${BUSKER_TIP_MIN}–${BUSKER_TIP_MAX} WB.`;
      return;
    }
    tipping = true;
    render();
    let res = null;
    try {
      res = await client?.tipBusker?.(Math.trunc(Number(amount)));
    } catch {
      res = { ok: false, code: 'offline' };
    }
    tipping = false;
    if (!res?.ok) say(tipErrorText(res));
    render();
  }

  function open() {
    if (layers?.blocked) return false;
    if (opened) { render(); return true; }
    opened = true;
    const ok = layers?.open?.(el, BUSKER_WIN_ID, () => { opened = false; paintPill(); });
    if (ok === false) { opened = false; return false; }
    render();
    return true;
  }

  function close() {
    if (!opened) return;
    layers?.close?.(BUSKER_WIN_ID);
    opened = false;
    paintPill();
  }

  function isOpen() { return opened; }

  /** Proximity in metres; the pill shows within BUSKER_MUSIC_RADIUS_M and hides beyond it. */
  function updateProximity(d) {
    const n = Number(d);
    distM = d == null || !Number.isFinite(n) ? null : n;
    paintPill();
  }

  function onResult(res) {
    if (res?.action === 'tip' && res?.ok === false && !tipping) say(tipErrorText(res));
    render();
  }

  pillMute.addEventListener('click', () => {
    try { audio?.setMuted?.(!isMuted()); } catch (e) { console.error('[quadfun]', e); }
    render();
  });
  pillVol.addEventListener('input', () => {
    const n = Number(pillVol.value);
    try { audio?.setVolume?.(Math.max(0, Math.min(1, n / 100))); } catch (e) { console.error('[quadfun]', e); }
  });
  pillDance.addEventListener('click', () => {
    try { onDance?.(); } catch (e) { console.error('[quadfun]', e); }
  });
  pillTip.addEventListener('click', () => { open(); });

  const offs = [];
  if (client?.on) {
    offs.push(client.on('cfg', () => {
      if (client?.cfg?.on === false) close();
      render();
    }));
    offs.push(client.on('state', () => render()));
    offs.push(client.on('board', () => render()));
    offs.push(client.on('dance', () => render()));
    offs.push(client.on('result', onResult));
  }
  if (econClient?.on) offs.push(econClient.on('state', () => render()));

  render();
  const host = doc?.querySelector?.('.ui-hud') || doc?.getElementById?.('ui') || doc?.body;
  if (host && !pill.isConnected) host.append(pill);

  return {
    el,
    pill,
    open,
    close,
    isOpen,
    render,
    updateProximity,
    dispose() {
      for (const off of offs) { try { off?.(); } catch { /* ignore */ } }
      offs.length = 0;
      close();
      el.remove?.();
      pill.remove?.();
    },
  };
}
