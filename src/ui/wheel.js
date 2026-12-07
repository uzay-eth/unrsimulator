// Expression wheel: emotes (radial on desktop, grid on phones) and preset phrases. Works offline (own avatar).
import { h } from './util.js';
import { ICONS } from './icons.js';

const DEFAULT_LABELS = { wave: 'Wave', cheer: 'Cheer', sit: 'Sit', dance: 'Dance', point: 'Point', shrug: 'Shrug', clap: 'Clap', laugh: 'Laugh' };

export function createWheel(api, { onChange, isCompact }) {
  const emotes = (api.emotes && api.emotes.length ? api.emotes : Object.keys(DEFAULT_LABELS)).slice(0, 8);
  const labels = api.emoteLabels || DEFAULT_LABELS;
  const phrases = api.phrases || [];

  const root = h('div', 'wheel'); root.hidden = true;
  const scrim = h('div', 'modal-scrim');
  const card = h('div', 'wheel-card allow-scroll'); card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', 'Emotes and phrases');
  const head = h('div', 'modal-head');
  head.append(h('h2', 'modal-title', 'Express yourself'));
  const close = h('button', 'icon-btn'); close.type = 'button'; close.innerHTML = ICONS.close; close.setAttribute('aria-label', 'Close');
  head.append(close);
  const tabs = h('div', 'wheel-tabs');
  const tabE = h('button', 'cust-tab', 'Emotes'); const tabP = h('button', 'cust-tab', 'Phrases');
  for (const b of [tabE, tabP]) { b.type = 'button'; b.setAttribute('role', 'tab'); }
  tabs.append(tabE, tabP);

  const cols = h('div', 'wheel-cols');
  const secE = h('section', 'wheel-sec wheel-emotes');
  const ring = h('div', 'wheel-ring');
  const hub = h('div', 'wheel-hub'); const hubTitle = h('div', 'wheel-hub-t', 'Emotes'); const hubSub = h('div', 'wheel-hub-s', 'Click an emote, or press 1–8 while open');
  hub.append(hubTitle, hubSub);
  ring.appendChild(hub);
  const R = 118;
  emotes.forEach((name, i) => {
    const b = h('button', 'wheel-item'); b.type = 'button'; b.dataset.emote = name;
    const a = -Math.PI / 2 + (i / emotes.length) * Math.PI * 2;
    b.style.setProperty('--x', (Math.cos(a) * R).toFixed(1) + 'px'); b.style.setProperty('--y', (Math.sin(a) * R).toFixed(1) + 'px');
    const ic = h('span', 'wheel-ic'); ic.innerHTML = ICONS['e_' + name] || ICONS.smile;
    const lb = h('span', 'wheel-lb', labels[name] || name);
    const key = h('kbd', 'wheel-key', String(i + 1));
    b.append(ic, lb, key);
    b.addEventListener('click', () => { doEmote(name); });
    b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { hubTitle.textContent = labels[name] || name; hubSub.textContent = 'Click or press ' + (i + 1) + ' while open'; } });
    b.addEventListener('pointerleave', () => { hubTitle.textContent = 'Emotes'; hubSub.textContent = 'Click an emote, or press 1–8 while open'; });
    ring.appendChild(b);
  });
  secE.append(ring);

  const secP = h('section', 'wheel-sec wheel-phrases');
  secP.append(h('div', 'wheel-h', 'Quick phrases'));
  const grid = h('div', 'wheel-grid');
  phrases.forEach((txt, i) => {
    const b = h('button', 'phrase-btn', txt); b.type = 'button';
    b.addEventListener('click', () => { doPhrase(i); });
    grid.appendChild(b);
  });
  secP.append(grid);
  cols.append(secE, secP);
  card.append(head, tabs, cols, h('p', 'wheel-note', 'Phrases show as a speech bubble over your character. Nothing you can type, nothing to moderate.'));
  root.append(scrim, card);

  let tab = 'emotes';
  function setTab(t) {
    tab = t;
    tabE.setAttribute('aria-selected', String(t === 'emotes')); tabP.setAttribute('aria-selected', String(t === 'phrases'));
    root.dataset.tab = t;
  }
  tabE.addEventListener('click', () => setTab('emotes')); tabP.addEventListener('click', () => setTab('phrases'));
  setTab('emotes');

  function doEmote(name) {
    if (typeof api.emote === 'function') api.emote(name);
    else if (api.net && typeof api.net.emote === 'function') api.net.emote(name);
    api_close();
  }
  function doPhrase(i) {
    if (typeof api.phrase === 'function') api.phrase(i);
    else if (api.net && typeof api.net.phrase === 'function') api.net.phrase(i);
    api_close();
  }
  function api_close() { if (!root.hidden) { root.hidden = true; if (onChange) onChange(); } }
  scrim.addEventListener('click', api_close); close.addEventListener('click', api_close);

  return {
    el: root,
    get isOpen() { return !root.hidden; },
    open(t) { if (!root.hidden) return; root.hidden = false; setTab(t === 'phrases' ? 'phrases' : 'emotes'); card.scrollTop = 0; if (onChange) onChange(); },
    close: api_close,
    toggle() { root.hidden ? this.open() : api_close(); },
    /** number keys: 1..8 do the emote (also while the wheel is open) */
    emoteByIndex(i) { const name = emotes[i]; if (!name) return false; doEmote(name); return true; },
  };
}
