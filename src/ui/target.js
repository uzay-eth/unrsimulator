// Target frame (Adventurer look): the player or talkable NPC the engine has selected. Actions only where they exist.
import { h, cssHex } from './util.js';
import { ICONS } from './icons.js';
import { BANNERS } from './lookstore.js';
import { addBadge } from './social/verified.js';

export function createTarget(api, { chat, toast }) {
  const root = h('div', 'tgt'); root.hidden = true; root.setAttribute('role', 'region'); root.setAttribute('aria-label', 'Selected character');
  const stripe = h('span', 'tgt-stripe');
  const main = h('div', 'tgt-main');
  const head = h('div', 'tgt-head');
  const lv = h('span', 'tgt-lv'); const nm = h('span', 'tgt-name');
  const x = h('button', 'tgt-x'); x.type = 'button'; x.innerHTML = ICONS.close; x.setAttribute('aria-label', 'Deselect');
  head.append(lv, nm, x);
  const sub = h('div', 'tgt-sub');
  const acts = h('div', 'tgt-acts');
  main.append(head, sub, acts);
  root.append(stripe, main);
  let cur = null, following = null;

  function clear() { if (typeof api.select === 'function') api.select(null); set(null); }
  x.addEventListener('click', clear);

  function btn(label, icon, fn, cls) {
    const b = h('button', 'btn btn-sm tgt-btn ' + (cls || '')); b.type = 'button';
    if (icon) { const i = h('span', 'tgt-ic'); i.innerHTML = icon; b.append(i); }
    b.append(h('span', null, label)); b.addEventListener('click', () => { fn(); b.blur(); }); acts.append(b); return b;
  }
  function render() {
    acts.textContent = '';
    head.querySelector('.vbadge')?.remove();
    if (!cur) return;
    const b = Number.isInteger(cur.banner) && cur.banner >= 0 && cur.banner < BANNERS.length ? BANNERS[cur.banner] : null;
    const fmtDetail = typeof api.academics?.formatDetail === 'function' ? api.academics.formatDetail : null;
    let acad = null;
    if (fmtDetail) {
      const live = cur.kind === 'player' ? api.net?.players?.get?.(cur.id) : null;
      acad = live?.academic || api.academics?.getPeerAcademic?.(cur.id) || null;
      const det = fmtDetail({ name: cur.name, level: cur.level, role: cur.role, academic: acad, kind: cur.kind });
      stripe.style.background = det.accent || (b ? cssHex(b.color) : 'rgba(255,255,255,.3)');
      lv.textContent = cur.level != null ? 'Lv ' + cur.level : ''; lv.hidden = cur.level == null;
      nm.textContent = det.name;
      sub.textContent = det.kind === 'staff'
        ? `${det.role} · ${det.kindLabel}`
        : `${det.kindLabel} · ${det.standing} · ${det.college ? `${det.college} — ${det.department}` : det.department}`;
    } else {
      stripe.style.background = b ? cssHex(b.color) : 'rgba(255,255,255,.3)';
      lv.textContent = cur.level != null ? 'Lv ' + cur.level : ''; lv.hidden = cur.level == null;
      nm.textContent = String(cur.name || (cur.kind === 'npc' ? 'Someone' : 'Player')).slice(0, 40);
      sub.textContent = cur.kind === 'npc' ? (cur.role ? String(cur.role).slice(0, 50) : 'Talkable character') : (b ? b.short : 'No banner');
    }
    if (cur.kind === 'player') addBadge(nm, api.net?.players?.get?.(cur.id)); // UNR verified
    btn('Wave', ICONS.e_wave, () => { if (typeof api.emote === 'function') api.emote('wave'); });
    const isFollowing = following != null && (following === `${cur.kind}:${cur.id}` || following === cur.id); // engine ids are "kind:id"
    if (typeof api.follow === 'function') btn(isFollowing ? 'Stop' : 'Follow', ICONS.follow, () => { api.follow(isFollowing ? null : cur); }, isFollowing ? 'is-on' : '');
    const f = api.net && api.net.features;
    if (cur.kind === 'player' && f && (f.chat || f.pm) && chat) {
      const nmv = cur.name;
      // a simulated student fails these softly, exactly like a busy real player — never naming bots
      const simStudent = acad?.sim === true;
      const busy = () => toast(nmv + ' is busy right now.');
      if (f.pm) btn('Message', ICONS.chat, () => { if (simStudent) return busy(); if (!chat.messagePlayer(cur.id, nmv)) toast('They need to say something in chat first, then you can message them.'); });
      btn('Block', ICONS.block, () => { const r = chat.blockPlayer(cur.id, nmv); if (r === true) { toast(nmv + ' is blocked.'); clear(); } else toast('They need to say something in chat first, then you can block them.'); });
      btn('Report', ICONS.flag, () => { if (simStudent) return busy(); chat.reportPlayer(cur.id, nmv); });
    }
  }
  function set(d) { cur = d && typeof d === 'object' ? d : null; root.hidden = !cur; render(); }
  return {
    el: root,
    get isOpen() { return !root.hidden; },
    set, setFollowing(f) { following = f && f.id != null ? f.id : null; render(); },
    refresh() { if (cur) render(); },
    hide() { set(null); },
  };
}
