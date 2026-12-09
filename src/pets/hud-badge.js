// Compact HUD pill for the summoned companion: icon, name, level, and an XP bar.
// Hidden unless pets are on and a pet is summoned. Clicking opens the Companion Pets window.
// No CSS import here, so node --test can load it.
import { PET_XP_TABLE, petByKind, petBySpecies, petLevelOfXp } from '../../shared/pets.js';
import { petShownName } from './client.js';
import { petIconSvg } from './icons.js';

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

function progressOf(active) {
  if (!active) return petLevelOfXp(0);
  let xp = Number(active.xp);
  if (!Number.isFinite(xp)) {
    const lv = Number(active.level);
    xp = Number.isInteger(lv) && PET_XP_TABLE[lv] != null ? PET_XP_TABLE[lv] : 0;
  }
  return petLevelOfXp(xp);
}

function speciesOf(active) {
  return petByKind(active?.kind) || petBySpecies(active?.species) || null;
}

/**
 * { client, onOpen, doc }.
 * -> { el, render, dispose }. The button stays hidden until cfg.on and state.active.
 */
export function createPetHudBadge({ client, onOpen = () => {}, doc = globalThis.document } = {}) {
  const el = mk(doc, 'button', 'pet-hud-badge');
  el.type = 'button';
  el.setAttribute('data-pet-hud', '');
  setHidden(el, true);

  const ico = mk(doc, 'span', 'pet-hud-ico');
  const text = mk(doc, 'span', 'pet-hud-text');
  const nameEl = mk(doc, 'span', 'pet-hud-name');
  const lvEl = mk(doc, 'span', 'pet-hud-lv');
  text.append(nameEl, lvEl);
  const track = mk(doc, 'span', 'pet-hud-xp-track');
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-valuemin', '0');
  const fill = mk(doc, 'span', 'pet-hud-xp-fill');
  track.append(fill);
  el.append(ico, text, track);

  el.addEventListener('click', () => {
    try { onOpen(); } catch (e) { console.error('[pets]', e); }
  });

  function render() {
    const active = client?.cfg?.on && client?.state?.active ? client.state.active : null;
    if (!active) {
      setHidden(el, true);
      el.removeAttribute('aria-label');
      return;
    }
    const spec = speciesOf(active);
    const prog = progressOf(active);
    const name = petShownName(active);
    const speciesName = spec?.name || 'Companion';
    const max = prog.max === true;
    const pct = max || !(prog.needForNext > 0) ? 100 : (prog.intoLevel / prog.needForNext) * 100;
    setHidden(el, false);
    el.classList.toggle('is-max', max);
    el.style.setProperty('--pet-c', spec ? '#' + (spec.color >>> 0).toString(16).padStart(6, '0').slice(-6) : '');
    ico.innerHTML = petIconSvg(active.species || active.kind);
    nameEl.textContent = name;
    lvEl.textContent = max ? `Lv ${prog.level}` : `Lv ${prog.level}`;
    lvEl.classList.toggle('is-max', max);
    fill.style.setProperty('width', `${pct}%`);
    track.classList.toggle('is-max', max);
    track.setAttribute('aria-valuemax', max ? '100' : String(prog.needForNext));
    track.setAttribute('aria-valuenow', max ? '100' : String(prog.intoLevel));
    const xpWords = max ? 'max level' : `${prog.intoLevel} of ${prog.needForNext} XP`;
    track.setAttribute('aria-valuetext', xpWords);
    el.setAttribute('aria-label', `${name}, Level ${prog.level} ${speciesName}, ${xpWords}. Open Companion Pets.`);
  }

  const offs = [];
  if (client?.on) {
    offs.push(client.on('cfg', render));
    offs.push(client.on('state', render));
    offs.push(client.on('levelup', render));
    offs.push(client.on('holder', render));
  }
  render();
  const host = doc?.querySelector?.('.ui-hud') || doc?.getElementById?.('ui') || doc?.body;
  if (host && !el.isConnected) host.append(el);

  return {
    el,
    render,
    dispose() {
      for (const off of offs) { try { off?.(); } catch { /* ignore */ } }
      offs.length = 0;
      el.remove?.();
    },
  };
}
