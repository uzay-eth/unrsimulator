// Top lane and small overlaps (docs/designs/phone-hud.md, 4, 6, 7). ctx: { engine, api, ui, uiRoot, hud }.
// On an upright phone this measures what is drawn at the top of the screen, asks planTopLane (top-lane.js, pure) where
// Juno's bar, the level-up banner and the toasts go, and publishes the answer as CSS variables and classes on the UI
// root (overlaps.css reads them). Persistent things keep their places; nothing here moves them.
// A desktop uses the same plan with each thing's own CSS top as its start (it moves down only as far as it must): at
// 1440x900 Juno's bar was drawn over the calm clock at the top centre, and a toast at 68 px would meet the bar once it
// sits under the clock. A phone on its side is left as it is.
import { planTopLane, below } from './top-lane.js';

const GAP = 8;
// persistent things of the top band: the clock row, the level bar, the quest scrolls and tracker, the ACTIVE QUEST
// card, the Snow Golem bar, the food-buff chips, the Menu button, the Visitor chip, the Help and loading chips (placed by
// src/ui/calm/hud.js), the round map and its place name
const FIXED = '.calm-clock, .calm-menu-btn, .hud-tl .chip-visitor, .help-hint, .real-loading-status, .mmo-abar, .mmo-scrolls, .mmo-tracker, .mmo-qnote, .mmo-pin-card, .golem-hud, .golem-chill, .qf-buff-hud, .hud-tr .minimap, .calm-place';
// the transient things, in the order they are read: a party invite (it has buttons and a timer), the level-up banner
// (MMO, else the classic card), then the small pops whose words cannot be shown again (the "+30 XP" pop, the Golem's
// and the hunt's toasts), and last the toast, which can: when the lane is full it is the toast that waits. `move` is the element whose `top` is set, `off` what to add to the
// placed top of the measured box to get that element's top (the classic card is centred on its 0-height root).
const TRANSIENTS = [
  { id: 'invite', sel: '.mmo-invite', must: true }, // never waits: its buttons and its timer must stay reachable
  { id: 'banner', sel: '.mmo-banner', replay: 'banner' },
  { id: 'lvlup', sel: '.lvlup-card', move: (el) => el.closest('.lvlup'), off: (h) => h / 2, box: (el) => { const b = boxOf(el.closest('.lvlup')), h = el.offsetHeight, w = el.offsetWidth; const top = b.top - h / 2; return { left: b.left - w / 2, right: b.left + w / 2, top, bottom: top + h, h }; } },
  { id: 'xppop', sel: '.xp-pop' },
  { id: 'gtoast', sel: '.golem-toast' },
  { id: 'hunt', sel: '.hunt-toasts' },
  { id: 'toast', sel: '.toast', replay: 'toast' },
];
// the chips of the left column the Snow Golem panel must not sit on (a phone; the panel is drawn at their place)
const GOLEM_CLEAR = '.hud-tl .chip-visitor, .help-hint, .real-loading-status';
const IDS = ['busker', ...TRANSIENTS.map((t) => t.id)];
const REPLAY_MS = { toast: 3600, banner: 3200 };

const drawn = (el) => {
  if (!el || el.hidden || el.closest('[hidden]') || el.getClientRects().length === 0) return false;
  const cs = getComputedStyle(el);
  return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0;
};
// drawn, or kept from being drawn only by this file (under an open conversation box, or Juno's bar waiting): what a
// plan must still count, or it would see the thing gone, put it back, see it again and flicker
const present = (el) => !!el && !el.hidden && !el.closest('[hidden]') && el.getClientRects().length > 0 && getComputedStyle(el).display !== 'none';
const drawnOrOurs = (el, ours) => (ours ? present(el) : drawn(el));
// a drawn element's box: its sides as drawn, and for what this plan moves its top and height without its transform
// (the entry animations of the banner and the toasts nudge and scale them; a top read through them would follow the
// animation). A persistent thing is taken as drawn.
function boxOf(el, drawnTop = false) {
  const r = el.getBoundingClientRect();
  if (drawnTop) return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, h: r.height };
  const h = el.offsetHeight || r.height;
  const top = Number.isFinite(el.offsetTop) ? cbTop(el) + el.offsetTop : r.top;
  return { left: r.left, right: r.right, top, bottom: top + h, h };
}
// the viewport top of the element's containing block, so a viewport top becomes the element's own `top`
function cbTop(el) {
  if (getComputedStyle(el).position === 'fixed') return 0;
  const p = el.offsetParent;
  return p ? p.getBoundingClientRect().top + p.clientTop : 0;
}

export function installOverlaps(ctx) {
  const root = ctx?.uiRoot;
  if (!root || typeof document === 'undefined') return null;
  let last = '';
  // id -> { el, queue: [{ text, sub }], left, right, h, start }: the words of a toast or banner that had to wait, in the
  // order they came (a second toast in the same element while the first waits must not drop the first)
  const waiting = new Map();
  const replayTimers = new Map(); // id -> timer: the banner's and the toast's own hide timers must not cancel each other

  function clear() {
    if (!last) return;
    last = '';
    for (const id of IDS) { root.classList.remove('ph-lane-' + id, 'ph-wait-' + id); root.style.removeProperty('--ph-top-' + id); }
  }

  function replay(id, item) {
    // shown again once there is room: the same element, the same words, the owner's own show classes
    const { el, text, sub } = item;
    if (id === 'toast') { el.textContent = text; el.hidden = false; el.classList.remove('show'); void el.offsetWidth; el.classList.add('show'); }
    else {
      const n = el.querySelector('.mmo-banner-n'), s = el.querySelector('.mmo-banner-s');
      if (n) n.textContent = text; if (s) s.textContent = sub || '';
      el.hidden = false; el.classList.remove('go'); void el.offsetWidth; el.classList.add('go');
    }
    clearTimeout(replayTimers.get(id));
    replayTimers.set(id, setTimeout(() => {
      replayTimers.delete(id);
      // hidden again only if its owner has not shown something else in it since
      const cur = id === 'toast' ? el.textContent : el.querySelector('.mmo-banner-n')?.textContent;
      if (cur === text) el.hidden = true;
    }, REPLAY_MS[id]));
  }

  // the boxes as their own CSS draws them: this plan's classes are lifted for the length of the read (no paint between)
  function measure(vw, limit, desk) {
    const lifted = desk ? [...root.classList].filter((c) => c.startsWith('ph-lane-') || c.startsWith('ph-wait-')) : [];
    for (const c of lifted) root.classList.remove(c);
    try {
      const pill = root.querySelector('.qf-busker-pill');
      const busker = drawnOrOurs(pill, root.classList.contains('ph-wait-busker')) ? { ...boxOf(pill), el: pill } : null;
      if (busker && desk) busker.start = busker.top;
      const transients = [];
      for (const t of TRANSIENTS) {
        const el = [...root.querySelectorAll(t.sel)].find((e) => !e.hidden && !e.closest('[hidden]') && e.getClientRects().length > 0 && getComputedStyle(e).display !== 'none');
        if (!el) continue;
        const b = t.box ? t.box(el) : boxOf(el);
        if (b.h > 0) transients.push({ id: t.id, left: Math.max(0, b.left), right: Math.min(vw, b.right), h: b.h, el, t, must: !!t.must, ...(desk ? { start: b.top } : {}) });
      }
      if (!busker && !transients.length && !waiting.size) return null;
      const fixed = [];
      for (const el of root.querySelectorAll(FIXED)) {
        if (!drawn(el)) continue;
        const b = boxOf(el, true);
        if (b.top < limit && b.bottom > b.top && b.right > b.left) fixed.push(b);
      }
      return { busker, transients, fixed };
    } finally { for (const c of lifted) root.classList.add(c); }
  }

  function layout() {
    const vw = window.innerWidth, vh = window.innerHeight;
    const compact = root.classList.contains('compact');
    if (compact && vh <= vw) { clear(); return; } // a phone on its side: as today
    const desk = !compact;
    // an open conversation box on a phone ends the lane at its top edge: what has no room above it waits, and Juno's
    // bar is not drawn under it (the box of a card page reaches up to the clock row)
    const dlg = compact ? [...(document.querySelectorAll?.('.npcdlg') || [])].find(drawn) : null;
    const dlgTop = dlg ? dlg.getBoundingClientRect().top : Infinity;
    const limit = Math.min(vh / 2, dlgTop - GAP);
    const m = measure(vw, vh / 2, desk);
    if (!m) { clear(); return; }
    const { busker, fixed } = m;
    const pill = busker?.el;
    // a toast or banner that waited and was then hidden by its own timer keeps its words and its size: it stays in the
    // plan, in its place in the reading order, and is shown again the moment the plan has room for it
    const found = new Map(m.transients.map((x) => [x.id, x]));
    const transients = [];
    for (const t of TRANSIENTS) {
      const x = found.get(t.id);
      if (x) { transients.push(x); continue; }
      const w = waiting.get(t.id);
      if (w) transients.push({ id: t.id, left: w.left, right: w.right, h: w.h, el: w.el, t, virtual: true, ...(desk ? { start: w.start } : {}) });
    }
    const plan = planTopLane({ vw, vh, gap: GAP, fixed, busker, transients, limit });

    const v = {}, on = new Set(), wait = new Set(plan.wait);
    if (busker) {
      if (plan.buskerTop + busker.h + GAP > dlgTop) wait.add('busker');
      else { v.busker = plan.buskerTop - cbTop(pill); on.add('busker'); }
    }
    for (const x of transients) {
      if (x.virtual) {
        // its owner hid it before there was room: shown again now that the plan has room (a toast after the banner)
        if (plan.tops[x.id] != null) {
          const w = waiting.get(x.id), next = w.queue.shift();
          if (!w.queue.length) waiting.delete(x.id);
          if (next) replay(x.id, { el: w.el, ...next });
        }
        continue;
      }
      if (wait.has(x.id) && x.t.replay) {
        const text = x.t.replay === 'toast' ? x.el.textContent : x.el.querySelector('.mmo-banner-n')?.textContent;
        if (text) {
          const w = waiting.get(x.id) || { el: x.el, queue: [] };
          Object.assign(w, { el: x.el, left: x.left, right: x.right, h: x.h, start: x.start });
          if (!w.queue.some((q) => q.text === text)) w.queue.push({ text, sub: x.el.querySelector?.('.mmo-banner-s')?.textContent || '' });
          waiting.set(x.id, w);
        }
      } else if (!wait.has(x.id) && waiting.has(x.id)) {
        // placed while up: these words are read now; words that waited before them are still to come
        const w = waiting.get(x.id), text = x.t.replay === 'toast' ? x.el.textContent : x.el.querySelector('.mmo-banner-n')?.textContent;
        w.queue = w.queue.filter((q) => q.text !== text);
        if (!w.queue.length) waiting.delete(x.id);
      }
      if (plan.tops[x.id] == null) continue;
      const mv = x.t.move ? x.t.move(x.el) : x.el;
      if (!mv) continue;
      v[x.id] = plan.tops[x.id] + (x.t.off ? x.t.off(x.h) : 0) - cbTop(mv);
      on.add(x.id);
    }
    // a virtual one still waiting is not drawn (its element is hidden anyway): no class for it
    for (const x of transients) if (x.virtual) wait.delete(x.id);

    const key = JSON.stringify(v) + [...wait].join();
    if (key === last) return;
    last = key;
    for (const id of IDS) {
      root.classList.toggle('ph-lane-' + id, on.has(id));
      root.classList.toggle('ph-wait-' + id, wait.has(id));
      if (id in v) root.style.setProperty('--ph-top-' + id, Math.round(v[id]) + 'px'); else root.style.removeProperty('--ph-top-' + id);
    }
  }

  // The Snow Golem panel on a phone: down by as much as it takes to clear the chips of its column (overlaps.css moves
  // it and the "Chilled" chip under it by --ph-golem-shift). Its own place is read with the shift taken off.
  let golemShift = 0;
  function placeGolem() {
    const g = root.querySelector('.golem-hud');
    let shift = 0;
    const hid = (el) => el.classList.contains('ph-under-dlg');
    if (g && root.classList.contains('compact') && window.innerHeight > window.innerWidth && drawnOrOurs(g, hid(g))) {
      const r = g.getBoundingClientRect(), own = r.top - golemShift;
      const chips = [];
      for (const el of root.querySelectorAll(GOLEM_CLEAR)) if (drawnOrOurs(el, hid(el))) { const b = el.getBoundingClientRect(); if (b.width > 0 && b.height > 0) chips.push({ left: b.left, top: b.top, right: b.right, bottom: b.bottom }); }
      shift = Math.max(0, Math.round(below(r.left, r.right, chips, own, GAP, r.height) - own));
    }
    if (shift === golemShift) return;
    golemShift = shift;
    root.classList.toggle('ph-golem-shift', shift > 0);
    if (shift > 0) root.style.setProperty('--ph-golem-shift', shift + 'px'); else root.style.removeProperty('--ph-golem-shift');
  }

  // A conversation box on a phone may reach up over the top band (a page with a card: overlaps.css). What it then lies
  // on is not drawn for as long as it does, so that no corner of the map or half of the level bar shows beside it;
  // the clock row is above its reach. The same way src/golem/golem.css hides the tracker under the boss bar.
  let under = [];
  function hideUnderDialog() {
    const next = [];
    const dlg = root.classList.contains('compact') ? [...(document.querySelectorAll?.('.npcdlg') || [])].find(drawn) : null;
    if (dlg) {
      const d = dlg.getBoundingClientRect();
      for (const el of root.querySelectorAll(FIXED)) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && r.left < d.right && r.right > d.left && r.top < d.bottom && r.bottom > d.top) next.push(el);
      }
    }
    for (const el of under) if (!next.includes(el)) el.classList.remove('ph-under-dlg');
    for (const el of next) el.classList.add('ph-under-dlg');
    under = next;
  }

  // Desktop: the resting chat lines are 352 px wide from 14 px in, and the key panel (first minutes) starts 360 px in
  // at 1440x900: a long line ran 6 px into the panel, more on a narrower window. While both are drawn on the same
  // rows the chat ends one gap before the panel (overlaps.css reads --ph-chat-max).
  let chatMax = 0;
  function guardChat() {
    let max = 0;
    if (!root.classList.contains('compact') && !root.classList.contains('is-mobile')) {
      const hint = root.querySelector('.hud-hint'), chat = root.querySelector('.chat.is-moba:not(.is-active)');
      if (hint && chat && drawn(hint) && chat.getClientRects().length) {
        const h = hint.getBoundingClientRect(), c = chat.getBoundingClientRect();
        if (h.width > 0 && h.top < c.bottom && h.bottom > c.top && h.left > c.left) max = Math.max(160, Math.floor(h.left - GAP - c.left));
      }
    }
    if (max === chatMax) return;
    chatMax = max;
    root.classList.toggle('ph-chat-max', max > 0);
    if (max > 0) root.style.setProperty('--ph-chat-max', max + 'px'); else root.style.removeProperty('--ph-chat-max');
  }

  // measured ten times a second, and at once in the frame something of the lane appears or goes (a toast is placed
  // before it is seen at its old place; the entry animations start transparent)
  let acc = 0, lastSig = '';
  const signature = () => {
    let sig = (root.querySelector('.qf-busker-pill')?.hidden === false ? '1' : '0') + (root.classList.contains('compact') ? 'c' : 'd');
    const g = root.querySelector('.golem-hud'); sig += g && !g.hidden ? 'g' : '-';
    const ch = root.querySelector('.golem-chill'); sig += ch && !ch.hidden ? 'c' : '-';
    const d = document.querySelector?.('.npcdlg'); sig += d && !d.hidden ? 'n' : '-';
    for (const t of TRANSIENTS) { const el = root.querySelector(t.sel); sig += el && !el.hidden ? '1' : '0'; }
    return sig;
  };

  return {
    layout,
    update(dt = 0) {
      // the conversation box scrolls by touch on a phone (src/ui/touch.js blocks every touchmove outside .allow-scroll)
      const dlg = root.querySelector(".npcdlg:not(.allow-scroll)") || document.querySelector?.(".npcdlg:not(.allow-scroll)");
      if (dlg) dlg.classList.add('allow-scroll');
      acc += Number(dt) || 0;
      const sig = signature();
      if (sig === lastSig && acc < 0.1) return;
      lastSig = sig; acc = 0;
      placeGolem();
      hideUnderDialog();
      guardChat();
      layout();
    },
  };
}
