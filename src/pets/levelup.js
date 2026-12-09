// Non-blocking pet level-up card (docs/designs/pets.md section 7.5).
// Top-center, pointer-events none, gone after 3.2 s. No CSS import, so node --test can load it.
import { petBonusText, petDisplayName } from '../../shared/pets.js';
import { petIconSvg } from './icons.js';

export const LEVELUP_MS = 3200;

function mk(doc, tag, cls, text) {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

/**
 * { doc, reducedMotion, setTimer, clearTimer }.
 * -> { el, show(ev), hide(), dispose() }.
 */
export function createPetLevelUpBanner({
  doc = globalThis.document,
  reducedMotion = () => false,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  const el = mk(doc, 'div', 'pet-levelup');
  el.setAttribute('aria-live', 'polite');
  el.hidden = true;
  el.setAttribute('hidden', '');

  const ico = mk(doc, 'span', 'pet-levelup-ico');
  const copy = mk(doc, 'div', 'pet-levelup-copy');
  const title = mk(doc, 'strong', 'pet-levelup-title');
  const bonus = mk(doc, 'span', 'pet-levelup-bonus');
  copy.append(title, bonus);
  el.append(ico, copy);
  if (doc?.body && !el.isConnected) doc.body.append(el);

  let timer = null;

  function hide() {
    if (timer != null) { clearTimer(timer); timer = null; }
    el.hidden = true;
    el.setAttribute('hidden', '');
  }

  function show(ev) {
    if (!ev || typeof ev !== 'object') return;
    if (timer != null) { clearTimer(timer); timer = null; }
    const name = petDisplayName(ev.kind || ev.species, typeof ev.name === 'string' ? ev.name : '');
    const level = Number.isFinite(Number(ev.level)) ? Math.floor(Number(ev.level)) : 0;
    ico.innerHTML = petIconSvg(ev.species || ev.kind);
    title.textContent = `${name} reached Pet Lv ${level}!`;
    bonus.textContent = petBonusText(level);
    el.classList.toggle('is-reduced', !!reducedMotion());
    el.hidden = false;
    el.removeAttribute('hidden');
    timer = setTimer(() => { timer = null; hide(); }, LEVELUP_MS);
    timer?.unref?.();
  }

  return {
    el,
    show,
    hide,
    dispose() {
      hide();
      el.remove?.();
    },
  };
}
