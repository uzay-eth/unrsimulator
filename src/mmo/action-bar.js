// Slim Level/XP strip for VITE_MENU_ESC=1 (the 1–4 action bar has been removed).
// Keeps class `.mmo-bottom` alongside `.mmo-abar` so calm HUD corner layout and caption lift track its real box.
import { h } from '../ui/util.js';
import { btn } from './ui.js';
import { xpStripModel } from './menu-esc.js';

export function createActionBar({
  progress,
  onOpenCharacter,
} = {}) {
  const el = h('div', 'mmo-bottom mmo-abar');
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', 'Level and experience');

  const stopPointer = (node) => {
    node.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
  };

  // ---------- Always-visible slim Level + XP strip (opens Character on click/tap) ----------
  const xpBtn = btn('', () => { onOpenCharacter?.(); xpBtn.blur(); }, 'mmo-xpstrip');
  const xpLv = h('span', 'mmo-xpstrip-lv');
  const xpLvPrefix = h('small', '', 'Lv');
  const xpLvNum = h('strong', '', '1');
  xpLv.append(xpLvPrefix, xpLvNum);
  const xpTrack = h('span', 'mmo-xpstrip-track');
  xpTrack.setAttribute('role', 'progressbar');
  xpTrack.setAttribute('aria-label', 'Experience');
  xpTrack.setAttribute('aria-valuemin', '0');
  const xpFill = h('i');
  xpTrack.append(xpFill);
  const xpVal = h('span', 'mmo-xpstrip-val', '0 / 60');
  xpBtn.append(xpLv, xpTrack, xpVal);
  stopPointer(xpBtn);

  el.append(xpBtn);

  let lastXpKey = '';
  function refreshXp() {
    const m = xpStripModel(progress);
    const k = `${m.level}|${m.xp}|${m.xpToNext}`;
    if (k === lastXpKey) return;
    lastXpKey = k;
    xpLvNum.textContent = String(m.level);
    xpFill.style.width = `${m.pct}%`;
    xpVal.textContent = m.valText;
    xpTrack.setAttribute('aria-valuemax', String(m.xpToNext));
    xpTrack.setAttribute('aria-valuenow', String(m.xp));
    xpBtn.title = `Level ${m.level} · ${m.xp} / ${m.xpToNext} XP (C)`;
    xpBtn.setAttribute('aria-label', m.ariaLabel);
  }

  let acc = 0;
  function update(dt) {
    acc -= dt;
    if (acc > 0) return;
    acc = 0.25;
    refreshXp();
  }

  refreshXp();

  return {
    el,
    xpEl: xpBtn,
    slot: () => false,
    refresh: refreshXp,
    update,
    setHidden: () => false,
    isHidden: () => false,
  };
}
