// Calm HUD: in play the screen belongs to the campus. Left on screen: a clock with the weather, the round map with the
// name of the place you are at, and one Menu button. Everything else is one tap away in that menu, which is the
// existing toolbar (src/ui/hud.js `.hud-tools`) shown as a labelled list, so whatever another feature adds to the
// toolbar (photo mode's camera, a new ride) is in the menu too. Keys are unchanged.
// This file never rewrites an existing UI file: it adds its own elements to the HUD root, moves two existing chips
// (players on campus, level) into the menu, folds the chat to its existing collapsed bar once, and hides the rest with
// CSS under `.unr-ui.calm` (calm.css). Every element it touches is listed in docs/calm-ui/RESULT.md.
import { h, fmtTime, tempText } from '../util.js';
import { weatherIcon } from '../icons.js';
import { planCorner, planDesktopLoad } from './corner.js';

const MENU_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4.5 7h15M4.5 12h15M4.5 17h15"/></svg>';
const T_MENU = 'Menu';
export const T_CLOCK = 'Reno time. Tap to change time and weather.'; // existing title of the time chip (hud.js)
/** The clock button's accessible name: the time, weather and temperature it shows (issue #105, 4). What it does is
 *  its `title`, which a screen reader gives as the description: the sentence is said once, not in both. With nothing
 *  shown yet this is '' and the button has no aria-label: its name is then the title itself. Pure. */
export function clockLabel(time, weather, temp) {
  return [time, weather, temp].filter((x) => typeof x === 'string' && x.trim()).join(', ');
}
/** Esc on the open menu list: does the focus go to the Menu button? Only when the list was opened from the keyboard
 *  (`openedBy` 'key') and the focus is still in the menu or nowhere: a mouse or a finger leaves no focus ring on Menu
 *  (a later Enter must not press it), and with the focus somewhere else (`focus` 'other': a field that a shortcut
 *  focused meanwhile, the clock) Menu does not take it (issue #105, from the review of PR #173). Pure. */
export function menuFocusOnEsc({ openedBy, focus }) { return openedBy === 'key' && focus !== 'other'; }
/** Where the focus was when Esc was pressed: 'none', 'menu' (the Menu button, the list or its head) or 'other'. `at`
 *  is the key event's target, not document.activeElement: the HUD's own Esc (src/ui/hud.js, heard first) has already
 *  taken the focus out of a typing field by then, and the field must still count as 'other'. Pure. */
export function escFocusKind(at, { body = null, root = null, menuBtn = null, tools = null, head = null } = {}) {
  if (!at || at === body || at === root || typeof at.nodeType !== 'number' || at.nodeType !== 1) return 'none';
  return at === menuBtn || !!tools?.contains(at) || !!head?.contains(at) ? 'menu' : 'other';
}
export const FIRST_HINT_S = 60, H_HINT_S = 12;

export function createCalmHud(api, { firstVisit }) {
  let hud = null, root = null, tr = null, tools = null, menuOpen = false, acc = 0, lastClock = '', lastPlace = '', placeAcc = 0;
  let hintTimer = 0, folded = false, cornerAcc = 0, lastCorner = '';
  let lastInput = 'pointer', openedBy = 'pointer'; // what the person used last (a key, or a mouse or finger), and to open the list

  const clock = h('button', 'calm-clock'); clock.type = 'button'; clock.title = T_CLOCK;
  const menuBtn = h('button', 'calm-menu-btn'); menuBtn.type = 'button'; menuBtn.innerHTML = MENU_ICON;
  menuBtn.setAttribute('aria-label', T_MENU); menuBtn.title = T_MENU; menuBtn.setAttribute('aria-expanded', 'false');
  const place = h('div', 'calm-place'); place.setAttribute('aria-live', 'polite');
  const head = h('div', 'calm-menu-head');

  clock.addEventListener('click', () => { closeMenu(); tool('.tool-settings'); clock.blur(); });
  menuBtn.addEventListener('click', () => { if (!menuOpen) openedBy = lastInput; setMenu(!menuOpen); });

  function tool(sel) { const b = root && root.querySelector('.hud-tools ' + sel); if (b) b.click(); }
  function setMenu(v) {
    menuOpen = !!v;
    root?.classList.toggle('calm-menu-open', menuOpen);
    menuBtn.setAttribute('aria-expanded', String(menuOpen));
    if (menuOpen) fitMenu();
    if (menuOpen && document.exitPointerLock && document.pointerLockElement) { try { document.exitPointerLock(); } catch { /* ignore */ } }
    if (!menuOpen) menuBtn.blur();
    if (!menuOpen) layoutCorner(); // the two chips step aside under the open list (calm.css): placed again as it closes
  }
  function closeMenu() { if (menuOpen) setMenu(false); }
  // the list ends inside the visible screen whatever sits above it (map, place name, the two chips) and scrolls by
  // touch (.allow-scroll opts it out of the touch layer's no-scroll rule), so every row is reachable on short phones
  function fitMenu() {
    if (!tools || !menuOpen) return;
    const vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
    const top = tools.getBoundingClientRect().top;
    tools.style.maxHeight = Math.max(88, Math.floor(vh - top - 12)) + 'px';
  }

  // Phones: this is the one owner of the top corners' small items. It stacks the clock, the loading chip while the campus
  // streams and the Help chip while it shows, one gap apart, and publishes each top and where the stack ends as variables
  // on the HUD root (calm.css reads them; nothing is moved out of its parent). With the MMO bar under the clock the two
  // chips go under the round map instead (corner.js has the rules). The year HUD's box starts under the stack
  // (--calm-col-bottom). Its chip and bars sit at the bottom of that box, above the stick; when the stack would reach
  // them, the Help chip takes the clock's row instead, never the Menu button's. A selected character's panel publishes
  // its bottom too (--calm-tgt-bottom), for the landscape Talk button under it.
  const shown = (el) => !!el && !el.hidden && el.getClientRects().length > 0;
  // the MMO quest tracker beside the quest scrolls, while it is drawn (src/mmo hides it under a window with visibility)
  const trackerBox = () => {
    const t = root.querySelector('.mmo-tracker');
    if (!shown(t) || getComputedStyle(t).visibility === 'hidden') return null;
    const r = t.getBoundingClientRect();
    return r.height > 0 ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
  };
  // The controls a chip must keep clear of, as they are drawn at this moment (corner.js `floors`): the touch buttons and
  // the stick's base (not the touch layer's full-screen boxes, which draw nothing), the snow row and its buttons, the
  // Adventurer quick bar, the chat, the Talk prompt and a selected person's panel. The snowball tally (its pill, and the
  // card it opens) stacks above the snow row inside the same cluster once a throw has hit.
  const FLOORS = '.touch-btn, .joy-base, .snow-carry-row, .snow-throw-btn, .snow-scoop-btn, .snow-tally-pill, .snow-tally-card, .qbar, .chat, .talk-hint, .tgt, .ph-emote';
  // Desktop: what the loading chip under the map also keeps clear of, while drawn (corner.js planDesktopLoad): the
  // chapter's title card, the key list, the "Press H for help" pill (counted from the moment it is meant to show, not
  // only once its fade-in has begun) and the year chip and its bars.
  const DESK = '.yr-title-card, .hud-hint, .help-hint, .yr-hud:not([hidden]) .yr-hud-anchor > :not(.yr-list)';
  const drawn = (el) => { if (!shown(el)) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && Number(cs.opacity) !== 0; };
  const boxesOf = (els, ok) => { const out = []; for (const el of els) if (ok(el)) { const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0) out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }); } return out; };
  const floorBoxes = () => boxesOf(root.querySelectorAll(FLOORS), drawn);
  const present = (el) => shown(el) && getComputedStyle(el).visibility !== 'hidden';
  // A chip's box as it is when drawn in full: a chip this layout keeps out (is-noroom: drawn as nothing) or shows as
  // its icon is measured with those classes lifted for the length of the read, so nothing is remembered from an
  // earlier screen size or orientation.
  const measure = (el) => {
    const lifted = ['is-noroom', 'is-icon'].filter((c) => el.classList.contains(c));
    for (const c of lifted) el.classList.remove(c);
    const r = el.getBoundingClientRect(), b = { left: r.left, top: r.top, right: r.right, bottom: r.bottom, h: el.offsetHeight, w: el.offsetWidth };
    for (const c of lifted) el.classList.add(c);
    return b.h > 0 ? b : null;
  };
  // relayout the moment one of these changes size, appears or goes (they mount after the HUD: looked for on each pass)
  const WATCH = '.mmo-bottom, .mmo-tracker, .chip-visitor, .snow-throw-wrap, .snow-tally-pill, .snow-tally-card, .touch-btns, .talk-hint, .qbar, .chat, .yr-hud-anchor, .hud-tr .minimap, .hud-hint';
  let ro = null; const watched = new WeakSet();
  const watch = (el) => { if (ro && el && !watched.has(el)) { watched.add(el); ro.observe(el); } };
  function layoutCorner() {
    if (!root || menuOpen) return; // under the open Menu list the chips are not drawn: nothing to place
    const compact = !!root.closest('.unr-ui')?.classList.contains('compact');
    const v = {};
    let helpIcon = false, helpHidden = false, loadHidden = false;
    const help = root.querySelector('.help-hint.is-chip'), load = root.querySelector('.real-loading-status');
    for (const el of root.querySelectorAll(WATCH)) watch(el);
    watch(document.querySelector('.yr-title-card'));
    // the right column starts under the round map and its place name (not under the open menu list, also in .hud-tr)
    let right = null;
    for (const el of [root.querySelector('.hud-tr .minimap'), place]) if (shown(el)) {
      const r = el.getBoundingClientRect();
      right = { top: Math.max(right?.top ?? -Infinity, r.bottom), edge: Math.max(right?.edge ?? -Infinity, r.right) };
    }
    const streaming = !!root.closest('.unr-ui')?.classList.contains('is-streaming-campus');
    if (compact && shown(clock)) {
      const gap = 8, c = clock.getBoundingClientRect();
      const bar = root.querySelector('.mmo-bottom');
      const visEl = root.querySelector('.hud-tl .chip-visitor');
      const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, h: el.offsetHeight }; };
      const vb = visEl && shown(visEl) ? measure(visEl) : null;
      // a chip counts while it is meant to show, also while this layout keeps it out (is-noroom: drawn as nothing)
      let hb = null;
      if (help && !help.hidden) { const m = measure(help); if (m) hb = { h: m.h, w: m.w, iconW: m.h }; }
      const lb = load && !load.hidden && streaming ? measure(load) : null;
      // the year chip and its bars need the room above the stick: their top, with the list (which shrinks) left out
      let need = Infinity;
      const a = root.querySelector('.yr-hud:not([hidden]) .yr-hud-anchor');
      if (a) for (const k of a.children) if (!k.classList.contains('yr-list') && shown(k)) need = Math.min(need, k.getBoundingClientRect().top);
      // the chapter's title card (its own layer, across the screen until the first step) counts too
      const card = document.querySelector('.yr-title-card');
      if (shown(card)) need = Math.min(need, card.getBoundingClientRect().top);
      const m = root.querySelector('.calm-menu-btn');
      const p = planCorner({ gap, clock: c, bar: shown(bar) ? box(bar) : null, visitor: vb, load: lb, help: hb, need,
        menuLeft: shown(m) ? m.getBoundingClientRect().left : Infinity, right, tracker: trackerBox(), floors: floorBoxes() });
      if (p.visitorTop != null) v['--calm-tl-top'] = p.visitorTop;
      if (p.loadTop != null) v['--calm-load-top'] = p.loadTop;
      if (p.helpTop != null) v['--calm-help-top'] = p.helpTop;
      if (p.helpLeft != null) v['--calm-help-left'] = p.helpLeft;
      helpIcon = !!p.helpIcon; helpHidden = !!p.helpHidden; loadHidden = !!p.loadHidden;
      v['--calm-col-bottom'] = p.colBottom;
    } else if (!compact) {
      // Desktop: the loading chip sits under the round map and its place name, as on phones, not in the bottom right
      // corner where the snow Throw button is (issue #179). calm.css reads the same variable, and draws the chip only
      // once it is published (.calm-load-placed), so a place name of several lines is never covered before this runs.
      // Where it would come within a gap of a selected person's panel, the chapter's title card or a control, it waits.
      const lb = load && !load.hidden && streaming ? measure(load) : null;
      const top = right ? right.top : shown(menuBtn) ? menuBtn.getBoundingClientRect().bottom : null;
      if (lb && top != null) {
        const obstacles = [...floorBoxes(), ...boxesOf(document.querySelectorAll(DESK), present)];
        const p = planDesktopLoad({ gap: 8, top, load: lb, obstacles });
        if (p.loadTop != null) v['--calm-load-top'] = p.loadTop;
        loadHidden = !!p.loadHidden;
      }
    }
    help?.classList.toggle('is-icon', helpIcon);
    help?.classList.toggle('is-noroom', helpHidden);
    load?.classList.toggle('is-noroom', loadHidden);
    const tg = root.querySelector('.tgt');
    if (compact && shown(tg)) v['--calm-tgt-bottom'] = tg.getBoundingClientRect().bottom;
    const key = JSON.stringify(v) + helpIcon + helpHidden + loadHidden;
    if (key === lastCorner) return;
    lastCorner = key;
    root.classList.toggle('calm-load-placed', '--calm-load-top' in v);
    for (const n of ['--calm-tl-top', '--calm-load-top', '--calm-help-top', '--calm-help-left', '--calm-col-bottom', '--calm-tgt-bottom']) {
      if (n in v) root.style.setProperty(n, Math.round(v[n]) + 'px'); else root.style.removeProperty(n);
    }
  }

  function attach(h0) {
    if (hud || !h0 || !h0.el) return;
    hud = h0; root = h0.el;
    tr = root.querySelector('.hud-tr'); tools = root.querySelector('.hud-tools');
    root.classList.add('calm-hud');
    tools?.classList.add('allow-scroll');
    window.addEventListener('resize', fitMenu);
    window.visualViewport?.addEventListener('resize', fitMenu);
    // the two status chips that are buttons or counts move into the menu head (their own code keeps updating them)
    const tl = root.querySelector('.hud-tl');
    for (const sel of ['.chip-people', '.chip-level']) { const c = tl && tl.querySelector(sel); if (c) head.append(c); }
    root.append(clock);
    window.addEventListener('resize', layoutCorner);
    // relayout the moment a corner item or the panel changes (the frame-loop poll below is only a fallback)
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(layoutCorner);
      for (const el of [clock, place, root.querySelector('.hud-tl .chip-visitor'), root.querySelector('.real-loading-status'), root.querySelector('.help-hint'), root.querySelector('.tgt')]) watch(el);
    }
    for (const el of [root.querySelector('.hud-tl .chip-visitor'), root.querySelector('.help-hint'), root.querySelector('.tgt')]) if (el) new MutationObserver(layoutCorner).observe(el, { attributes: true, attributeFilter: ['hidden'] });
    // the campus begins or ends streaming (a class on the UI root, src/real/skin.js): the loading chip comes or goes
    const ui = root.closest('.unr-ui'); if (ui) new MutationObserver(layoutCorner).observe(ui, { attributes: true, attributeFilter: ['class'] });
    if (tr && tools) { tr.insertBefore(menuBtn, tr.firstChild); tr.insertBefore(head, tools); tr.insertBefore(place, head); }
    layoutCorner(); // the first placement now, not on the first frame
    // a tool picked from the menu closes the menu (the button's own handler has already run: this listener is on its parent)
    tools?.addEventListener('click', (e) => { if (menuOpen && e.target.closest('button')) closeMenu(); });
    // a tap anywhere else closes it; Esc too (heard after the HUD's own Esc in src/ui/hud.js, which closes panels and
    // takes the focus out of a typing field)
    document.addEventListener('pointerdown', (e) => { lastInput = 'pointer'; if (menuOpen && !e.target.closest('.calm-menu-btn, .hud-tools, .calm-menu-head, .presence-pop')) closeMenu(); }, true);
    window.addEventListener('keydown', (e) => {
      if (!e.repeat && !['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) lastInput = 'key'; // a held walk key is not "the keyboard opened it"
      if (!hud.isVisible || e.ctrlKey || e.metaKey || e.altKey) return;
      // Esc closes the list. Someone who opened it from the keyboard gets the focus back on the Menu button (issue #105, 4)
      if (e.key === 'Escape' && menuOpen) {
        e.preventDefault(); e.stopPropagation();
        const focus = escFocusKind(e.target, { body: document.body, root: document.documentElement, menuBtn, tools, head });
        closeMenu();
        if (menuFocusOnEsc({ openedBy, focus })) menuBtn.focus({ preventScroll: true });
        return;
      }
      const t = e.target, typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (typing || e.repeat) return;
      if (e.code === 'KeyH' && !e.shiftKey) hints(H_HINT_S); // H still opens the help (hud.js); the key list shows with it
    }, true);
  }

  function hints(sec) {
    if (!root) return;
    clearTimeout(hintTimer);
    root.classList.add('calm-hints');
    hintTimer = setTimeout(() => root && root.classList.remove('calm-hints'), sec * 1000);
  }

  function refreshClock() {
    const a = api.getAtmosphere() || {}; const w = a.weather || {};
    const tt = typeof a.hours === 'number' ? fmtTime(a.hours) : '';
    const temp = tempText(w.tempC);
    const k = tt + '|' + (w.label || '') + '|' + temp + '|' + w.code + '|' + !!a.isNight;
    if (k === lastClock) return; lastClock = k;
    clock.textContent = '';
    const t = h('span', 'calm-clock-t', tt);
    const ic = h('span', 'calm-clock-ic'); ic.innerHTML = weatherIcon(w, a.isNight);
    const wx = h('span', 'calm-clock-w', w.label || ''); // existing weather labels (atmosphere)
    clock.append(t, ic, wx);
    if (temp) clock.append(h('span', 'calm-clock-deg', temp));
    const name = clockLabel(tt, w.label || '', temp);
    if (name) clock.setAttribute('aria-label', name); else clock.removeAttribute('aria-label');
  }
  function refreshPlace() {
    const p = api.getPlayer(); const list = api.places || [];
    let best = null, bd = 70;
    for (const q of list) { const d = Math.hypot(q.x - p.x, q.z - p.z); if (d < bd) { bd = d; best = q; } }
    const n = best ? best.name : '';
    if (n !== lastPlace) { lastPlace = n; place.textContent = n; }
  }

  return {
    attach,
    show() {
      if (!root) return;
      if (firstVisit) hints(FIRST_HINT_S);
      refreshClock(); refreshPlace(); layoutCorner();
    },
    update(dt) {
      if (!root || !hud.isVisible) return;
      // the chat starts folded to its pill (its existing collapsed bar) the first time it appears; one tap opens it as today
      if (!folded && hud.chat && hud.chat.isVisible) { folded = true; if (hud.chat.isOpen && typeof hud.chat._collapse === 'function') hud.chat._collapse(true); }
      acc -= dt; placeAcc -= dt;
      if (acc <= 0) { acc = 0.5; refreshClock(); if (menuOpen && root.classList.contains('has-modal')) closeMenu(); }
      if (placeAcc <= 0) { placeAcc = 0.6; refreshPlace(); }
      cornerAcc -= dt;
      if (cornerAcc <= 0) { cornerAcc = 0.2; layoutCorner(); } // the year HUD mounts later; the loading chip comes and goes
    },
    get menuOpen() { return menuOpen; },
    setMenu,
    hints,
  };
}
