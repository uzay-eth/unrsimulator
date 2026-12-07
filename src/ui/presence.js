// Player counter chip: "Just you on campus right now" offline or alone, "12 on campus" when others are here. Never an error.
// When the net layer reports how many of each banner are on campus ('count' event {n, banners: {index: n}} or net.banners), tapping the chip lists them.
import { h, cssHex } from './util.js';
import { ICONS } from './icons.js';
import { createNetWatch } from './netutil.js';
import { BANNERS } from './lookstore.js';

export function createPresenceChip(api) {
  const el = h('div', 'chip chip-people');
  el.setAttribute('aria-live', 'polite');
  const icon = h('span', 'chip-people-icon'); icon.innerHTML = ICONS.users;
  const dot = h('i', 'presence-dot');
  const text = h('span', 'chip-people-text');
  el.append(icon, text, dot);
  const pop = h('div', 'presence-pop'); pop.hidden = true;
  el.append(pop);
  let last = '', banners = null, popOpen = false, popKey = '', stoppedChip = '';

  const watch = createNetWatch(api);
  const take = (b) => {
    if (!b || typeof b !== 'object') return null;
    const out = [];
    const entries = Array.isArray(b) ? b.map((n, i) => [i, n]) : Object.entries(b).map(([i, n]) => [Number(i), n]);
    for (const [i, n] of entries) if (Number.isInteger(i) && i >= 0 && i < BANNERS.length && Number.isFinite(n) && n > 0) out.push([i, Math.floor(n)]);
    return out.length ? out.sort((a, b2) => b2[1] - a[1] || a[0] - b2[0]) : null;
  };
  watch.on('count', (p) => { banners = take(p && typeof p === 'object' ? p.banners : null) || (api.net && take(api.net.banners)); });

  function renderPop() {
    const key = JSON.stringify(banners) + popOpen;
    if (key === popKey) return; popKey = key;
    pop.textContent = '';
    pop.hidden = !(popOpen && banners);
    if (pop.hidden) return;
    pop.append(h('div', 'presence-pop-h', 'Banners on campus'));
    for (const [i, n] of banners) {
      const r = h('div', 'presence-pop-row'); const c = h('span', 'bn-chip'); c.style.background = cssHex(BANNERS[i].color);
      r.append(c, h('span', 'presence-pop-n', BANNERS[i].short), h('span', 'presence-pop-c', String(n)));
      pop.append(r);
    }
  }
  el.addEventListener('click', () => { if (!banners) return; popOpen = !popOpen; renderPop(); });
  document.addEventListener('pointerdown', (e) => { if (popOpen && !el.contains(e.target)) { popOpen = false; renderPop(); } });

  function update() {
    watch.check();
    const n = api.net;
    const state = (n && n.state) || 'off';
    // the server's count arrives at most every 2 s; players we can already see are proof enough
    const seen = n && n.players && n.players.size ? n.players.size + 1 : 0;
    const count = Math.max(seen, n && Number.isFinite(n.count) ? Math.max(0, Math.floor(n.count)) : 0);
    const online = state === 'online';
    const alone = !online || count <= 1;
    if (!online) banners = null;
    const label = stoppedChip && !online ? stoppedChip : alone ? 'Just you on campus right now' : count + ' on campus';
    const cls = (online ? 'is-online' : state === 'off' ? 'is-off' : 'is-wait') + (banners ? ' has-banners' : '');
    const key = label + '|' + cls;
    if (key !== last) {
      last = key;
      text.textContent = label;
      el.classList.remove('is-online', 'is-off', 'is-wait', 'has-banners'); for (const c of cls.split(' ')) el.classList.add(c);
      el.title = stoppedChip && !online ? 'The shared campus is not available in this window. You can keep exploring on your own.' : online ? (alone ? 'Connected. Nobody else is on campus yet.' : banners ? 'Players on campus right now. Tap to see their banners.' : 'Players on campus right now')
        : state === 'off' ? 'Playing on your own'
          : 'Looking for the shared campus. You can keep playing.';
      el.setAttribute('role', banners ? 'button' : 'status'); el.tabIndex = banners ? 0 : -1;
    }
    renderPop();
  }
  update();
  /** the net layer stopped for good (banned, replaced, ...): say so instead of "Just you on campus" */
  return { el, update, setStopped(chip) { stoppedChip = chip || ''; last = ''; update(); } };
}
