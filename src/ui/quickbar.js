// Quick bar (Adventurer look): numbered slots 1-7 for emotes, the phrase wheel and the broom. Keys 1-7 on desktop, taps on phones.
import { h } from './util.js';
import { ICONS } from './icons.js';
// the same drawing as src/fly/ui.js BROOM_ICON, kept here so the quick bar does not pull the lazy-loaded flight module in
const BROOM_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20 15 9"/><path d="m14 6 4 4"/><path d="M15 9c2.5-1.2 4.8-.6 6 1-1.6 1.2-3.5 3.2-5 4.8-1.4-1.3-2.5-2.8-1-5.8Z"/><path d="M17.5 11.5 20 9"/></svg>';

export function createQuickBar(api, { openPhrases }) {
  const root = h('div', 'qbar'); root.hidden = true; root.setAttribute('role', 'toolbar'); root.setAttribute('aria-label', 'Quick bar');
  const labels = api.emoteLabels || {};
  const emote = (name, fallback) => ({ id: 'e-' + name, label: labels[name] || fallback, icon: ICONS['e_' + name], run: () => { if (typeof api.emote === 'function') api.emote(name); } });
  // the broom is the only ride: the slot the bike had (7). api.fly is there only when the build has the broom.
  const broom = () => ({ id: 'm-broom', label: 'Broom', icon: BROOM_ICON, mode: 'broom', run: () => { if (api.fly?.toggle) api.fly.toggle(); } });
  const slots = [
    emote('wave', 'Wave'), emote('cheer', 'Cheer'), emote('dance', 'Dance'), emote('sit', 'Sit'), emote('clap', 'Clap'),
    { id: 'phrases', label: 'Phrases', icon: ICONS.phrases, run: () => openPhrases() },
    broom(),
  ];
  const els = slots.map((s, i) => {
    const b = h('button', 'qb-slot'); b.type = 'button'; b.setAttribute('aria-label', s.label + ' (' + (i + 1) + ')'); b.title = s.label + ' (' + (i + 1) + ')';
    const ic = h('span', 'qb-ic'); ic.innerHTML = s.icon || ICONS.smile;
    b.append(ic, h('span', 'qb-n', String(i + 1)), h('span', 'qb-l', s.label));
    b.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
    b.addEventListener('click', () => { s.run(); b.blur(); });
    root.append(b); return b;
  });
  let lastMode = null;
  return {
    el: root,
    get isShown() { return !root.hidden; },
    setShown(v) { root.hidden = !v; },
    trigger(i) { const s = slots[i]; if (!s) return false; s.run(); return true; },
    update() {
      if (root.hidden) return;
      const p = api.getPlayer(); const m = p ? p.mode : null;
      if (m === lastMode) return; lastMode = m;
      slots.forEach((s, i) => { if (s.mode) els[i].classList.toggle('is-on', m === s.mode); });
    },
  };
}
