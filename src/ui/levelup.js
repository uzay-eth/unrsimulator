// Level-up flourish (no audio) and small "+N XP" pops. Both are plain DOM; text only.
import { h } from './util.js';
import { ICONS } from './icons.js';

export function createLevelUp(api) {
  const root = h('div', 'lvlup'); root.hidden = true; root.setAttribute('role', 'status'); root.setAttribute('aria-live', 'polite');
  const rays = h('div', 'lvlup-rays'); const ring = h('div', 'lvlup-ring');
  const card = h('div', 'lvlup-card');
  const star = h('span', 'lvlup-star'); star.innerHTML = ICONS.star;
  const t1 = h('div', 'lvlup-t', 'Level up!'); const t2 = h('div', 'lvlup-n'); const t3 = h('div', 'lvlup-s', 'Keep exploring the campus.');
  card.append(star, t1, t2, t3);
  const sparks = h('div', 'lvlup-sparks');
  for (let i = 0; i < 14; i++) { const s = h('i'); s.style.setProperty('--a', (i * 360 / 14).toFixed(1) + 'deg'); s.style.setProperty('--d', (90 + (i % 3) * 26) + 'px'); s.style.animationDelay = ((i % 4) * 40) + 'ms'; sparks.append(s); }
  root.append(rays, ring, sparks, card);
  let timer = 0;
  let queuedLevel = null;
  let unsubDone = null;
  const tutActive = () => !!(api?.onboard?.tutorial?.active || root.closest?.('.onb-tut-active'));
  const present = (level) => {
    t2.textContent = 'Level ' + level;
    root.hidden = false; root.classList.remove('go'); void root.offsetWidth; root.classList.add('go');
    clearTimeout(timer); timer = setTimeout(() => { root.hidden = true; }, 3400);
  };
  const clearWait = () => {
    if (unsubDone) { unsubDone(); unsubDone = null; }
  };
  const flush = () => {
    clearWait();
    if (queuedLevel === null || tutActive()) return;
    const lv = queuedLevel; queuedLevel = null;
    present(lv);
  };
  function show(level) {
    if (tutActive()) {
      queuedLevel = level;
      if (!unsubDone && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        const onDone = () => flush();
        window.addEventListener('unr:onboard-done', onDone, { once: true });
        unsubDone = () => window.removeEventListener('unr:onboard-done', onDone);
      }
      return;
    }
    queuedLevel = null;
    clearWait();
    present(level);
  }
  function hide() {
    queuedLevel = null;
    clearWait();
    clearTimeout(timer); timer = 0;
    root.hidden = true; root.classList.remove('go');
  }
  // xp pops: only for discoveries, walking would flood the screen
  const pop = h('div', 'xp-pop'); pop.hidden = true;
  let popTimer = 0;
  function xpPop(d) {
    if (!d || !(d.amount >= 10)) return;
    const what = d.reason === 'building' ? 'First visit: ' : d.reason === 'landmark' ? 'Landmark found: ' : d.reason === 'npc' ? 'Met ' : '';
    const detail = typeof d.detail === 'string' ? d.detail.slice(0, 40) : '';
    pop.textContent = '+' + Math.round(d.amount) + ' XP' + (what || detail ? '  ' + what + detail : '');
    pop.hidden = false; pop.classList.remove('go'); void pop.offsetWidth; pop.classList.add('go');
    clearTimeout(popTimer); popTimer = setTimeout(() => { pop.hidden = true; }, 2600);
  }
  return { els: [root, pop], showLevelUp: show, hide, xpPop };
}
