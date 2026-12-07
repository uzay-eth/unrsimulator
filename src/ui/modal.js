// Centred modal with scrim, used for settings and about.
import { h } from './util.js';
import { ICONS } from './icons.js';
import { helpFeatures, shortRows } from './help-rows.js';

export function createModal(title, cls, onChange) {
  const el = h('div', 'modal ' + (cls || '')); el.hidden = true;
  const scrim = h('div', 'modal-scrim');
  const card = h('div', 'modal-card allow-scroll'); card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', title);
  const head = h('div', 'modal-head');
  const t = h('h2', 'modal-title', title);
  const x = h('button', 'icon-btn'); x.type = 'button'; x.innerHTML = ICONS.close; x.setAttribute('aria-label', 'Close');
  head.append(t, x);
  const body = h('div', 'modal-body');
  card.append(head, body); el.append(scrim, card);
  const api = {
    el, body, head, titleEl: t,
    get isOpen() { return !el.hidden; },
    open() { el.hidden = false; if (onChange) onChange(); },
    close() { if (el.hidden) return; el.hidden = true; if (onChange) onChange(); },
  };
  scrim.addEventListener('click', () => api.close());
  x.addEventListener('click', () => api.close());
  return api;
}

/**
 * The short controls list (About panel): [key, what] pairs, in the same words as Help (src/ui/help-rows.js). Rows about
 * a feature with a switch (broom, snow, photo mode, the MMO shell, the calm HUD's Menu button) are there only while it is
 * on: `f` is helpFeatures(api) when the caller has it, otherwise the build's switches decide.
 */
export function controlsRows(isMobile, f = helpFeatures({ isMobile })) {
  return shortRows({ ...f, mobile: !!isMobile });
}
