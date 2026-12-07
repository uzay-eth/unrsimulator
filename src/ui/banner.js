// Banner picker: the player's college or school (plain text, colour chip). Shown once on first entry, changeable in the character sheet.
import { h, cssHex } from './util.js';
import { createModal } from './modal.js';
import { BANNERS, NO_BANNER, getLook, commitLook, markBannerChosen } from './lookstore.js';

export function createBannerPicker(api, { onChange }) {
  const modal = createModal('Choose your banner', 'modal-banner', onChange);
  const b = modal.body;
  b.append(h('p', 'bn-intro', 'Your banner colours your name tag and the pennant you carry. Pick the college or school you belong to, or travel without one. You can change it any time in your character sheet.'));
  const list = h('div', 'bn-list'); list.setAttribute('role', 'radiogroup'); list.setAttribute('aria-label', 'Banner');
  const rows = [];
  const mk = (idx, title, sub, color) => {
    const r = h('button', 'bn-row'); r.type = 'button'; r.setAttribute('role', 'radio'); r.dataset.banner = String(idx);
    const chip = h('span', 'bn-chip'); if (color != null) chip.style.background = cssHex(color); else chip.classList.add('is-none');
    const t = h('span', 'bn-text'); t.append(h('span', 'bn-name', title)); if (sub) t.append(h('span', 'bn-sub', sub));
    r.append(chip, t);
    r.addEventListener('click', () => pick(idx));
    rows.push({ idx, el: r }); list.append(r);
  };
  BANNERS.forEach((bn, i) => mk(i, bn.short, bn.name, bn.color));
  b.append(list);
  const skip = h('button', 'btn btn-ghost bn-skip', 'Skip: no banner for now'); skip.type = 'button';
  skip.addEventListener('click', () => pick(NO_BANNER));
  b.append(skip);

  function sync() { const cur = getLook(api).banner; for (const r of rows) r.el.setAttribute('aria-checked', String(r.idx === cur)); }
  function pick(idx) {
    const look = getLook(api);
    look.banner = idx; markBannerChosen(); commitLook(api);
    modal.close();
  }
  // closing without choosing (X, Esc, scrim) is a skip: the question is asked once
  const origClose = modal.close.bind(modal);
  modal.close = () => { if (!modal.isOpen) return; markBannerChosen(); origClose(); };
  return {
    el: modal.el,
    get isOpen() { return modal.isOpen; },
    open() { sync(); modal.open(); },
    close() { modal.close(); },
  };
}
