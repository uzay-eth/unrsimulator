// Owned-broom picker: lists every broom the player owns as buttons (wood name, +level, which is ridden).
// Choosing one calls client.equip(wood). Mounted inside the Broom Master panel and, later, inside the Bag.
// No CSS import here so node --test can load this module directly.
import { h } from '../ui/util.js';
import { WOOD_PALETTE, broomIconSvg, buildPickerModel, formatResult } from './panel-model.js';

export function createBroomPicker({ client, onEquipResult = null } = {}) {
  let disposed = false;
  let inFlight = false;
  let statusText = '';
  let statusError = false;

  const el = h('div', 'broom-picker');
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', 'Choose a broom to ride');

  const msgEl = h('p', 'broom-picker-msg');
  msgEl.hidden = true;

  const listEl = h('div', 'broom-picker-list');
  listEl.setAttribute('role', 'group');
  listEl.setAttribute('aria-label', 'Owned brooms');

  const statusEl = h('p', 'broom-picker-status');
  if (typeof onEquipResult !== 'function') statusEl.setAttribute('aria-live', 'polite');
  statusEl.hidden = true;

  el.append(msgEl, listEl, statusEl);

  function choose(woodId) {
    if (disposed || inFlight || typeof client?.equip !== 'function') return;
    inFlight = true;
    statusText = '';
    statusError = false;
    refresh();
    Promise.resolve(client.equip(woodId)).then((res) => {
      if (disposed) return;
      inFlight = false;
      if (typeof onEquipResult === 'function') {
        onEquipResult(res);
      } else {
        const formatted = formatResult(res);
        if (formatted && !formatted.ok) {
          statusText = formatted.headline;
          statusError = true;
        } else if (formatted && formatted.ok) {
          statusText = formatted.headline;
          statusError = false;
        }
      }
      refresh();
    });
  }

  function refresh() {
    if (disposed) return;
    const m = buildPickerModel({
      cfg: client?.cfg,
      state: client?.state ?? null,
      flying: typeof client?.flying === 'function' ? !!client.flying() : false,
      inFlight,
    });

    if (m.mode !== 'ok') {
      listEl.replaceChildren();
      listEl.hidden = true;
      msgEl.textContent = m.message;
      msgEl.hidden = false;
      statusText = '';
      statusEl.textContent = '';
      statusEl.hidden = true;
      return;
    }

    msgEl.hidden = !m.note;
    msgEl.textContent = m.note || '';
    listEl.hidden = false;

    const nodes = m.items.map((item) => {
      const btn = h('button', 'broom-pick-btn');
      btn.type = 'button';
      btn.dataset.wood = item.id;
      btn.dataset.broomFocus = `pick:${item.id}`;
      btn.setAttribute('aria-pressed', item.riding ? 'true' : 'false');
      const pal = WOOD_PALETTE[item.id] || WOOD_PALETTE.pine;
      btn.style.setProperty('--broom-wood', pal.accent);
      if (item.riding) btn.classList.add('is-riding');
      btn.disabled = item.disabled;

      const ico = h('span', 'broom-ico');
      ico.innerHTML = broomIconSvg(item.id, item.glowTier);

      const name = h('span', 'broom-pick-name', item.name);
      const meta = h('span', 'broom-pick-meta');
      const lv = h('span', `broom-lv is-glow-${item.glowTier}`, item.levelText);
      meta.append(lv);
      if (item.riding) meta.append(h('span', 'broom-pill is-riding', 'Riding'));

      btn.append(ico, name, meta);
      btn.addEventListener('click', () => {
        if (item.riding || item.disabled) return;
        choose(item.id);
      });
      return btn;
    });
    listEl.replaceChildren(...nodes);

    statusEl.hidden = !statusText;
    statusEl.textContent = statusText;
    statusEl.classList.toggle('is-error', statusError);
  }

  const offs = [];
  if (typeof client?.on === 'function') {
    const offState = client.on('state', () => { if (!disposed) refresh(); });
    const offCfg = client.on('cfg', () => { if (!disposed) refresh(); });
    if (typeof offState === 'function') offs.push(offState);
    if (typeof offCfg === 'function') offs.push(offCfg);
  }

  refresh();

  return {
    el,
    refresh,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const off of offs) { try { off(); } catch {} }
      offs.length = 0;
      el.replaceChildren();
      el.remove();
    },
  };
}
