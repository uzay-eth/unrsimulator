// The MMO bottom bar: level and XP, quick slots 1 to 3 (snowball, wave, broom) and the window buttons
// (Character, Bag, Quests, Map, System). Two themes from the same markup: .mmo-theme-b (calm glass, the default) and
// .mmo-theme-a (ornate: carved frame, parchment, metal). On a phone the bar is reduced (mmo.css) so the joystick and
// the action buttons stay free.
import { h } from '../ui/util.js';
import { SVG, btn } from './ui.js';

export function createBottomBar({ engine, api, progress, hud, toast, open }) {
  const el = h('div', 'mmo-bottom');
  el.setAttribute('role', 'toolbar'); el.setAttribute('aria-label', 'Character bar');
  const lv = h('div', 'mmo-lvbox'); const lvNum = h('strong', 'mmo-lvnum', '1'); lv.append(h('small', '', 'Lv'), lvNum);
  const xp = h('div', 'mmo-xp'); const xpFill = h('i'); const xpText = h('span', 'mmo-xp-t'); xp.append(xpFill, xpText);
  xp.setAttribute('role', 'progressbar'); xp.setAttribute('aria-label', 'Experience');
  const tool = (sel) => hud.el.querySelector('.hud-tools ' + sel) || hud.el.querySelector(sel);
  const SLOTS = [
    { key: '1', label: 'Snowball', icon: SVG.snow, run() { if (api.snow?.throwNow) api.snow.throwNow(0.35); else toast('Snowball fights are off.'); }, off: () => !api.snow },
    { key: '2', label: 'Wave', icon: SVG.wave, run() { api.emote?.('wave'); } },
    { key: '3', label: 'Broom', icon: SVG.broom, run() { if (api.fly?.toggle) api.fly.toggle(); else toast('Broom flight is off.'); }, off: () => !api.fly, on: () => engine.player.mode === 'broom' },
  ];
  const slots = h('div', 'mmo-slots');
  const slotEls = SLOTS.map((s, i) => {
    const b = btn('', () => slot(i), 'mmo-slot');
    b.innerHTML = s.icon; b.append(h('kbd', '', s.key)); b.title = s.label + ' (' + s.key + ')'; b.setAttribute('aria-label', s.label + ', key ' + s.key);
    slots.append(b); return b;
  });
  const mid = h('div', 'mmo-mid'); mid.append(xp, slots);
  const menu = h('div', 'mmo-menubtns');
  const mb = (label, icon, fn, cls) => { const b = btn('', fn, 'mmo-mb ' + cls); b.innerHTML = icon; b.append(h('span', '', label)); b.title = label; b.setAttribute('aria-label', label); menu.append(b); return b; };
  mb('Character', SVG.person, () => open.character(), 'mb-char');
  const bag = mb('Bag', SVG.bag, () => { const t = tool('.tool-bag'); if (t && !t.hidden) t.click(); else toast('The bag opens while a treasure hunt is on.'); }, 'mb-bag');
  mb('Quests', SVG.quests, () => open.quests(), 'mb-quests');
  mb('Map', SVG.map, () => { const t = tool('.tool-map'); if (t) t.click(); else toast('The map is not available.'); }, 'mb-map');
  mb('System', SVG.system, () => open.system(), 'mb-system');
  el.append(lv, mid, menu);

  function slot(i) {
    const s = SLOTS[i]; if (!s) return;
    const b = slotEls[i]; b.classList.remove('is-press'); void b.offsetWidth; b.classList.add('is-press');
    try { s.run(); } catch (e) { console.error('[mmo] slot', s.label, e); }
  }
  let key = '';
  function refresh() {
    const l = progress?.level ?? 1, x = progress?.xp ?? 0, n = progress?.xpToNext ?? 1;
    const k = l + '|' + x + '|' + n;
    if (k === key) return; key = k;
    lvNum.textContent = String(l);
    xpFill.style.width = Math.max(0, Math.min(100, (x / n) * 100)).toFixed(1) + '%';
    xpText.textContent = x + ' / ' + n + ' XP';
    xp.setAttribute('aria-valuenow', String(x)); xp.setAttribute('aria-valuemax', String(n));
  }
  let acc = 0;
  function update(dt) {
    acc -= dt; if (acc > 0) return; acc = 0.25;
    refresh();
    SLOTS.forEach((s, i) => { slotEls[i].classList.toggle('is-on', !!s.on?.()); slotEls[i].classList.toggle('is-off', !!s.off?.()); });
    const bt = tool('.tool-bag'); bag.classList.toggle('is-off', !bt || bt.hidden);
  }
  refresh();
  return { el, refresh, update, slot };
}
