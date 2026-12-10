// Phone HUD, item 2 (docs/designs/phone-hud.md): EMOTE leaves the right thumb cluster and sits as one 44 px round button
// directly beside the resting Chat pill (one social corner: Chat and Emote). It opens the same wheel as the old touch
// button: it presses the Menu's hidden `.tool-emote` tool, whose handler is the HUD's own toggleWheel (src/ui/hud.js).
// While it is drawn the HUD root carries `ph-emote-on` and density.css takes the old `.t-emote` out of the cluster; the
// moment the Chat pill is not on screen (chat hidden or not mounted, its panel open, the Menu list open, a window that
// hides the chat) or the spot beside it is taken, the button goes and `.t-emote` is back exactly as before, so the wheel
// is always one tap away. touch.js, chat.js and hud.js are not edited: everything is read from outside.
import { ICONS } from '../../icons.js';

export const EMOTE_SIZE = 44;
export const EMOTE_GAP = 8;
// what the button may never cover: the stick's base, the other touch buttons, the chat's resting lines, the snow
// cluster, the quest and year chips, the Talk prompt and a selected person's panel
export const EMOTE_AVOID = '.joy-base, .touch-btn:not(.t-emote), .chat-feed .chat-line, .chat-strip .chat-line, .snow-carry-row, .snow-throw-btn, .snow-scoop-btn, .snow-pile-hint, .snow-tally-pill, .snow-tally-card, .yr-hud-anchor > :not(.yr-list), .mmo-tracker, .mmo-scrolls, .mmo-qnote, .talk-hint, .tgt, .qbar';

const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/**
 * Where the emote button goes, or that it does not show. `pill`: the resting Chat pill's box (null when it is not on
 * screen); `avoid`: boxes it must not touch; `vw`/`vh`: the viewport; `blocked`: the Menu list or anything else that
 * means "not now". It sits `gap` px right of the pill, centred on the pill's height, inside the screen by `gap`.
 * Returns { show, left, top, right, bottom }. Pure.
 */
export function emotePlacement({ pill = null, avoid = [], vw = Infinity, vh = Infinity, blocked = false, size = EMOTE_SIZE, gap = EMOTE_GAP } = {}) {
  if (blocked || !pill || !(pill.right > pill.left) || !(pill.bottom > pill.top)) return { show: false };
  const left = pill.right + gap, top = (pill.top + pill.bottom) / 2 - size / 2;
  const box = { left, top, right: left + size, bottom: top + size };
  if (box.left < 0 || box.top < 0 || box.right > vw - gap || box.bottom > vh) return { show: false };
  for (const a of avoid) if (a && overlaps(box, a)) return { show: false };
  return { show: true, ...box };
}

export function installEmoteButton(ctx) {
  const { api, hud } = ctx || {};
  const root = hud && hud.el;
  if (!api || !api.isMobile || !root || typeof document === 'undefined') return null;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ph-emote';
  btn.innerHTML = ICONS.smile || '';
  btn.setAttribute('aria-label', 'Emote');
  btn.title = 'Emote';
  btn.tabIndex = -1; // as the touch buttons: a finger control, the keyboard has G
  btn.hidden = true;
  root.append(btn);

  // the same toggle as the old button: the Menu's emote tool runs the HUD's toggleWheel; if a build has no such tool,
  // the old touch button's own handler (it listens for pointerdown)
  const toggle = () => {
    const tool = root.querySelector('.hud-tools .tool-emote');
    if (tool) { tool.click(); return; }
    const old = root.querySelector('.touch-btns .t-emote');
    if (old) old.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
  };
  // Opened on click, not on pointerdown as the old button: the wheel's scrim lies over this button (the old one sits in
  // the touch layer above it), and a tap's click is hit-tested after the wheel has opened, so a wheel opened on
  // pointerdown would be closed again by that click on its own scrim.
  btn.addEventListener('pointerdown', (e) => { e.stopPropagation(); btn.classList.add('is-down'); });
  const up = () => btn.classList.remove('is-down');
  btn.addEventListener('pointerup', up); btn.addEventListener('pointercancel', up); btn.addEventListener('pointerleave', up);
  btn.addEventListener('click', (e) => { e.stopPropagation(); up(); toggle(); });
  btn.addEventListener('contextmenu', (e) => e.preventDefault());

  const drawn = (el) => {
    if (!el || el.hidden) return false;
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    if (el.getClientRects().length === 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05;
  };
  const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
  // the resting Chat pill in whichever mode the chat is in: the MOBA box's pill, or the folded bar / phone strip
  function pillEl() {
    const chat = root.querySelector('.chat');
    if (!chat || chat.hidden || chat.classList.contains('is-active') || chat.classList.contains('is-typing')) return null;
    if (chat.classList.contains('is-moba')) { const b = chat.querySelector('.chat-moba-btn'); return drawn(b) ? b : null; }
    const bar = chat.querySelector('.chat-bar');
    const panelOpen = !chat.classList.contains('is-collapsed');
    return !panelOpen && drawn(bar) ? bar : null;
  }

  let on = false, acc = 0, lastKey = '';
  function place() {
    const p = pillEl();
    const blocked = root.classList.contains('calm-menu-open') || root.classList.contains('has-modal') || root.classList.contains('chat-typing');
    const avoid = [];
    if (p && !blocked) for (const el of root.querySelectorAll(EMOTE_AVOID)) if (drawn(el)) avoid.push(rect(el));
    const vv = window.visualViewport;
    const at = emotePlacement({ pill: p ? rect(p) : null, avoid, vw: (vv && vv.width) || window.innerWidth, vh: (vv && vv.height) || window.innerHeight, blocked });
    const rr = root.getBoundingClientRect();
    const key = at.show ? Math.round(at.left - rr.left) + ',' + Math.round(at.top - rr.top) : 'off';
    if (key === lastKey) return;
    lastKey = key;
    on = at.show;
    if (on) { btn.style.left = Math.round(at.left - rr.left) + 'px'; btn.style.top = Math.round(at.top - rr.top) + 'px'; }
    btn.hidden = !on;
    root.classList.toggle('ph-emote-on', on);
  }
  // at once when the chat opens or closes, a window opens or the Menu list opens (the frame poll is the fallback)
  const mo = new MutationObserver(() => place());
  mo.observe(root, { attributes: true, attributeFilter: ['class'] });
  let chatSeen = null;
  const watchChat = () => {
    const c = root.querySelector('.chat');
    if (c && c !== chatSeen) { chatSeen = c; mo.observe(c, { attributes: true, attributeFilter: ['class', 'hidden'], subtree: true }); }
  };
  watchChat();
  place();
  return {
    el: btn,
    get on() { return on; },
    update(dt) {
      acc -= dt;
      if (acc > 0) return;
      acc = 0.1;
      watchChat();
      place();
    },
  };
}
