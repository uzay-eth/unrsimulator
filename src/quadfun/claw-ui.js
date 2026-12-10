// Wolf Pack Claw — the campus keepsake crane window (docs/designs/quad-attractions.md section 3.2).
// Every play drops a bound campus keepsake (100% prize rate); the exact odds of all 12 keepsakes are
// shown on the machine. No CSS import here, so node --test can load it.
// Prize-copy hygiene: the words this machine must never say are checked against this file's source and
// its rendered text by ui.test.mjs, so keep them out of this file entirely (comments included).
import {
  CLAW_COST, CLAW_DAILY_CAP, CLAW_PRIZES, clawPrizeById, clawOddsPct,
} from '../../shared/quadfun.js';
import { keepsakeIconSvg, attractionIconSvg } from './icons.js';
import { SPEND_WITH_ACCOUNT } from '../playfirst/copy.js';

export const CLAW_WIN_ID = 'qf-claw';

const OFFLINE_TEXT = 'Not connected to the campus server right now.';

const GROUPS = [
  { key: 'hat', label: 'Small Hats', groupLabel: 'Small Hat', is: (id) => id.startsWith('wear.hat.') },
  { key: 'plushie', label: 'Pet Plushies', groupLabel: 'Pet Plushie', is: (id) => id.startsWith('plush.') },
  { key: 'keychain', label: 'Campus Keychains', groupLabel: 'Campus Keychain', is: (id) => id.startsWith('keychain.') },
];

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

function prizeId(prize) {
  return String(prize?.id ?? prize?.kind ?? '');
}

function pctOf(prize) {
  const raw = clawOddsPct(prize);
  let n = typeof raw === 'string' ? parseFloat(raw) : Number(raw);
  if (!Number.isFinite(n) && Number.isFinite(Number(prize?.weight))) n = (Number(prize.weight) / 10000) * 100;
  return Number.isFinite(n) ? n : 0;
}

function groupOf(prize) {
  const byField = GROUPS.find((g) => g.key === prize?.group);
  if (byField) return byField;
  const id = prizeId(prize);
  return GROUPS.find((g) => g.is(id)) || GROUPS[0];
}

function silverOf(econClient, client) {
  const n = Number(econClient?.state?.silver ?? client?.silver);
  return Number.isFinite(n) ? Math.floor(n) : 0;
}

function clawErrorText(res, cost) {
  const code = res?.code || '';
  if (code === 'visitor') return SPEND_WITH_ACCOUNT; // PLAY_FIRST: a visitor keeps Wolf Bucks, an account spends them
  if (code === 'quadfun_off' || code === 'disabled') return 'The Wolf Pack Claw is off right now.';
  if (code === 'offline') return OFFLINE_TEXT;
  if (code === 'not_enough_silver') return `Need ${cost} WB to drop the claw.`;
  if (code === 'claw_cap' || code === 'daily_cap' || code === 'cap') return 'No plays left today — come back tomorrow for more.';
  if (code === 'not_at_place') return 'Walk closer to the Wolf Pack Claw on the Quad first.';
  if (code === 'rate') return 'Give the claw a moment and try again.';
  if (code === 'bag_full') return 'Your Bag is full — make a free slot first.';
  return 'The campus server did not answer just now.';
}

// The little gantry drawn over the tray: rail, cable, claw. Decorative; CSS animates it on .is-dropping.
const GANTRY_SVG =
  '<svg class="qf-claw-gantry" viewBox="0 0 320 96" aria-hidden="true" preserveAspectRatio="xMidYMin meet">' +
  '<rect class="qf-g-rail" x="10" y="6" width="300" height="7" rx="3.5"/>' +
  '<g class="qf-g-cable"><line x1="160" y1="13" x2="160" y2="46"/></g>' +
  '<g class="qf-g-claw"><path class="qf-g-arm" d="M160 46c-7 0-11 3.6-12.4 9l-5 11c-1.2 3 .4 6 3.4 6 2 0 3.8-1.2 4.6-3l2.4-6h8l2.4 6c.8 1.8 2.6 3 4.6 3 3 0 4.6-3 3.4-6l-5-11c-1.4-5.4-5.4-9-12.4-9z"/></g>' +
  '</svg>';

/**
 * { client, econClient, layers, toast, onPlayAnim, doc, win }.
 * -> { open, close, isOpen, render, dispose }.
 * onPlayAnim(stageEl, prize) is an optional hook for the 3D layer when a drop runs.
 */
export function createClawUi({
  client,
  econClient = null,
  layers,
  toast = () => {},
  onPlayAnim = null,
  doc = globalThis.document,
  win = globalThis.window,
} = {}) {
  let opened = false;
  let busy = false;
  let lastPrize = null;

  const el = mk(doc, 'section', 'mmo-win qf-win qf-claw-win');
  el.setAttribute('data-win', CLAW_WIN_ID);
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Wolf Pack Claw');

  const head = mk(doc, 'header', 'mmo-win-head qf-head');
  const titleBox = mk(doc, 'div', 'qf-title-box');
  const title = mk(doc, 'h2', 'mmo-win-title qf-title', 'Wolf Pack Claw');
  const subtitle = mk(doc, 'span', 'qf-subtitle', 'Campus Keepsake Crane');
  titleBox.append(title, subtitle);
  const closeBtn = mk(doc, 'button', 'mmo-x qf-x', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close Wolf Pack Claw');
  closeBtn.addEventListener('click', () => close());
  head.append(titleBox, closeBtn);

  const body = mk(doc, 'div', 'mmo-win-body qf-body allow-scroll');
  el.append(head, body);

  function say(text) { if (text) { try { toast(text); } catch { /* ignore */ } } }

  function state() { return client?.state || {}; }

  function costOf() {
    const c = Number(state().clawCost);
    return Number.isFinite(c) && c > 0 ? c : CLAW_COST;
  }

  function capOf() {
    const c = Number(state().clawCap);
    return Number.isFinite(c) && c > 0 ? c : CLAW_DAILY_CAP;
  }

  function leftOf() {
    const n = Number(state().clawLeft);
    return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : capOf();
  }

  function blockReason() {
    if (client?.cfg?.on === false) return 'The Wolf Pack Claw is off right now.';
    if (client?.state?.ok === false) return OFFLINE_TEXT;
    if (busy) return 'Dropping the claw…';
    if (leftOf() <= 0) return 'No plays left today — come back tomorrow for more.';
    const cost = costOf();
    if (silverOf(econClient, client) < cost) return `Need ${cost} WB — you have ${wb(silverOf(econClient, client))}.`;
    return null;
  }

  function paintStage() {
    const stage = mk(doc, 'div', 'qf-claw-stage');
    stage.setAttribute('data-qf-claw-stage', '');
    if (lastPrize) stage.classList.add('is-won');
    const gantry = mk(doc, 'div', 'qf-claw-gantry-wrap');
    gantry.innerHTML = GANTRY_SVG;
    const tray = mk(doc, 'div', 'qf-claw-tray');
    tray.setAttribute('data-qf-claw-tray', '');
    const display = CLAW_PRIZES.filter((p) => prizeId(p).startsWith('plush.')).slice(0, 3);
    for (const p of display) {
      const t = mk(doc, 'span', 'qf-claw-tray-plush');
      t.innerHTML = keepsakeIconSvg(prizeId(p));
      t.setAttribute('aria-hidden', 'true');
      tray.append(t);
    }
    const prizeCard = mk(doc, 'div', 'qf-claw-prize');
    prizeCard.setAttribute('data-qf-claw-prize', '');
    if (lastPrize) {
      const id = prizeId(lastPrize);
      const g = groupOf(lastPrize);
      const ico = mk(doc, 'span', 'qf-claw-prize-ico');
      ico.innerHTML = keepsakeIconSvg(id);
      const meta = mk(doc, 'div', 'qf-claw-prize-meta');
      meta.append(mk(doc, 'strong', 'qf-claw-prize-name', String(lastPrize.name || id)));
      meta.append(mk(doc, 'span', 'qf-claw-prize-tag', g.groupLabel));
      const badges = mk(doc, 'span', 'qf-claw-prize-badges');
      badges.append(mk(doc, 'span', 'qf-badge qf-badge-gold', 'Saved to Bag!'));
      if (g.key === 'hat') badges.append(mk(doc, 'span', 'qf-badge', 'Wear from Bag!'));
      meta.append(badges);
      prizeCard.append(ico, meta);
    } else {
      setHidden(prizeCard, true);
    }
    stage.append(gantry, tray, prizeCard);
    return stage;
  }

  function paintBar() {
    const bar = mk(doc, 'div', 'qf-claw-bar');
    const silver = silverOf(econClient, client);
    const wbEl = mk(doc, 'span', 'qf-wb', wb(silver));
    wbEl.setAttribute('data-qf-wb', '');
    wbEl.setAttribute('aria-label', `${silver} Wolf Bucks`);
    const playsEl = mk(doc, 'span', 'qf-plays', `Plays left today: ${leftOf()} / ${capOf()}`);
    playsEl.setAttribute('data-qf-plays', '');
    const cost = costOf();
    const playBtn = mk(doc, 'button', 'qf-btn qf-btn-gold qf-claw-play', `Drop the Claw · ${cost} WB`);
    playBtn.type = 'button';
    playBtn.setAttribute('data-qf-claw-play', '');
    const reason = blockReason();
    playBtn.disabled = !!reason;
    if (reason) playBtn.setAttribute('title', reason);
    playBtn.addEventListener('click', () => { play(); });
    const status = mk(doc, 'p', 'qf-status', reason || 'Ready — every play drops a bound campus keepsake.');
    status.setAttribute('data-qf-claw-status', '');
    status.setAttribute('aria-live', 'polite');
    bar.append(wbEl, playsEl, playBtn, status);
    return bar;
  }

  function paintOdds() {
    const sec = mk(doc, 'section', 'qf-odds');
    sec.setAttribute('data-qf-odds', '');
    sec.append(mk(doc, 'h3', 'qf-h', 'Souvenir Odds'));
    sec.append(mk(doc, 'p', 'qf-note',
      'Every play drops a bound campus keepsake — no Wolf Bucks prizes, not tradeable.'));
    for (const g of GROUPS) {
      const items = CLAW_PRIZES.filter((p) => g.is(prizeId(p)));
      if (!items.length) continue;
      const total = items.reduce((s, p) => s + pctOf(p), 0);
      const row = mk(doc, 'div', 'qf-odds-group');
      row.setAttribute('data-qf-odds-group', g.key);
      const headRow = mk(doc, 'div', 'qf-odds-group-head');
      headRow.append(mk(doc, 'span', 'qf-odds-group-name', g.label));
      headRow.append(mk(doc, 'span', 'qf-odds-group-pct', `${total.toFixed(0)}%`));
      row.append(headRow);
      const chips = mk(doc, 'div', 'qf-odds-chips');
      for (const p of items) {
        const id = prizeId(p);
        const chip = mk(doc, 'span', 'qf-odds-chip');
        chip.setAttribute('data-qf-odds-item', id);
        const ico = mk(doc, 'span', 'qf-odds-ico');
        ico.innerHTML = keepsakeIconSvg(id);
        ico.setAttribute('aria-hidden', 'true');
        chip.append(ico);
        chip.append(mk(doc, 'span', 'qf-odds-name', String(p.name || id)));
        const pct = mk(doc, 'span', 'qf-odds-pct', `${pctOf(p).toFixed(1)}%`);
        pct.setAttribute('data-qf-odds-pct', '');
        chip.append(pct);
        chips.append(chip);
      }
      row.append(chips);
      sec.append(row);
    }
    return sec;
  }

  function paintCollection() {
    const sec = mk(doc, 'section', 'qf-collection');
    sec.setAttribute('data-qf-collection', '');
    const owned = new Set(Array.isArray(state().collection) ? state().collection.map(String) : []);
    const total = CLAW_PRIZES.length;
    const n = CLAW_PRIZES.filter((p) => owned.has(prizeId(p))).length;
    const h = mk(doc, 'h3', 'qf-h', `My Collection (${n} / ${total})`);
    h.setAttribute('data-qf-collection-count', '');
    sec.append(h);
    const shelf = mk(doc, 'div', 'qf-shelf');
    shelf.setAttribute('data-qf-shelf', '');
    for (const p of CLAW_PRIZES) {
      const id = prizeId(p);
      const got = owned.has(id);
      const tile = mk(doc, 'span', 'qf-shelf-tile' + (got ? ' is-collected' : ' is-sil'));
      tile.setAttribute('data-qf-keep', id);
      const ico = mk(doc, 'span', 'qf-shelf-ico');
      ico.innerHTML = keepsakeIconSvg(id);
      ico.setAttribute('aria-hidden', 'true');
      tile.append(ico);
      tile.append(mk(doc, 'span', 'qf-shelf-name', got ? String(p.name || id) : '···'));
      tile.setAttribute('aria-label', got ? String(p.name || id) : 'Not collected yet');
      shelf.append(tile);
    }
    sec.append(shelf);
    return sec;
  }

  function render() {
    body.replaceChildren();
    body.append(paintStage(), paintBar(), paintOdds(), paintCollection());
  }

  async function play() {
    if (busy) return;
    const reason = blockReason();
    if (reason) { render(); return; }
    busy = true;
    render();
    let res = null;
    try {
      res = await client?.playClaw?.();
    } catch {
      res = { ok: false, code: 'offline' };
    }
    busy = false;
    if (res?.ok && res.prize) {
      lastPrize = typeof res.prize === 'string' ? (clawPrizeById(res.prize) || { id: res.prize, name: res.prize }) : res.prize;
      const stage = body.querySelector?.('[data-qf-claw-stage]');
      if (stage) {
        stage.classList.add('is-dropping');
        try { onPlayAnim?.(stage, lastPrize); } catch (e) { console.error('[quadfun]', e); }
        stage.classList.add('is-won');
      }
    } else {
      say(clawErrorText(res, costOf()));
    }
    render();
  }

  function open() {
    if (layers?.blocked) return false;
    if (opened) { render(); return true; }
    opened = true;
    const ok = layers?.open?.(el, CLAW_WIN_ID, () => { opened = false; });
    if (ok === false) { opened = false; return false; }
    lastPrize = null;
    render();
    return true;
  }

  function close() {
    if (!opened) return;
    layers?.close?.(CLAW_WIN_ID);
    opened = false;
  }

  function isOpen() { return opened; }

  function onResult(res) {
    if (res?.action === 'claw' && res?.ok === false && !busy) say(clawErrorText(res, costOf()));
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

  render();

  return {
    el,
    open,
    close,
    isOpen,
    render,
    dispose() {
      for (const off of offs) { try { off?.(); } catch { /* ignore */ } }
      offs.length = 0;
      close();
      el.remove?.();
    },
  };
}
