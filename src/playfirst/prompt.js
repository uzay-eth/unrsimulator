// PLAY_FIRST save card (docs/designs/play-first.md step 5): "Save your student & progress", a small non-modal card a
// play-first visitor sees after the first reward, and again at most twice more. Two parts:
//   - createSaveScheduler: the rules, pure (now, events, a calm flag in; 'show' / 'hide' out), proven by
//     src/playfirst/prompt.test.mjs;
//   - mountSavePrompt: the card itself, a thin DOM layer over the scheduler, started from src/mmo/index.js.
// Its CSS (prompt.css) is imported by src/mmo/index.js next to mmo.css, so node --test can load this file.
//
// Rules (times in ms):
//   (a) first: after the visitor's first reward (year_reward of a first-chapter quest), when the Quest Complete card
//       closes, or FIRST_DELAY after the reward when the card was never open since it; never over the card;
//   (b) RETURN_DELAY after a dismissal ("Keep playing", Escape, or the sign-up opened and left);
//   (c) a later visit (a new page load) whose server state already has the first reward: once, VISIT_DELAY after play
//       starts;
//   at most MAX_SHOWS automatic shows per tab session, never within GAP of the previous one, and only at a calm moment
//   (no tutorial, flight, mount, window, menu, chat input, class, Quest Complete card): a due show waits for one.
//   Gone for good once the page signs in; hidden while visitorPlays(net) is false.
// Storage: sessionStorage 'unr.playfirst.v1' {v, n, last} (shows this tab session, the last one's time). Counts and
// times only; storage that throws is ignored (the rules then hold for this page only).
import { funnelMark } from '../funnel/index.js';
import { openEnroll } from '../ui/social/student.js';
import { visitorPlays } from './flag.js';
import { isPlayFirstQuest } from '../../shared/playfirst.js';
import { SAVE_TITLE, KEEP_PLAYING_LABEL, SAVE_REGION_LABEL, saveBody, saveLabel } from './copy.js';

export const PLAYFIRST_KEY = 'unr.playfirst.v1';
export const FIRST_DELAY = 8000;
export const RETURN_DELAY = 6 * 60 * 1000;
export const VISIT_DELAY = 20000;
export const GAP = 20000;
export const MAX_SHOWS = 3;

function readRec(storage) {
  try {
    const raw = storage?.getItem?.(PLAYFIRST_KEY);
    const v = raw ? JSON.parse(raw) : null;
    if (!v || typeof v !== 'object') return { n: 0, last: 0 };
    const n = Number.isInteger(v.n) && v.n >= 0 ? Math.min(v.n, MAX_SHOWS) : 0;
    const last = Number.isFinite(v.last) && v.last > 0 ? v.last : 0;
    return { n, last };
  } catch { return { n: 0, last: 0 }; }
}
function writeRec(storage, rec) {
  try { storage?.setItem?.(PLAYFIRST_KEY, JSON.stringify({ v: 1, n: rec.n, last: rec.last })); } catch { /* storage unavailable */ }
}

/**
 * The rules as a small state machine. deps: { storage (sessionStorage or null) }.
 * Events: reward(now), visit(at) (a later visit: play started at `at`), dismiss(now), signedIn().
 * tick(now, { eligible, calm, cardOpen }) -> 'show' | 'hide' | 'resume' | null. A card hidden while the page is not
 * eligible (a reconnect's gap) comes back as it was ('resume', not counted as another show) once it is again.
 */
export function createSaveScheduler({ storage = null } = {}) {
  const rec = readRec(storage);
  let pending = null;   // { kind: 'first' | 'return' | 'visit', at, sawCard? }
  let visible = false;
  let suspended = false;
  let gone = false;
  let rewardedHere = false;
  let visitDone = false;
  const take = (p) => { if (!gone && rec.n < MAX_SHOWS) pending = p; };
  return {
    /** the visitor's first reward on this page (year_reward of a first-chapter quest) */
    reward(now) {
      if (gone || rewardedHere) return;
      rewardedHere = true;
      visitDone = true; // this page earned it: not a later visit
      take({ kind: 'first', at: now, sawCard: false });
    },
    /** a later visit: the server already had the first reward when this page's play started at `at` */
    visit(at) {
      if (gone || visitDone || rewardedHere) return;
      visitDone = true;
      if (!pending) take({ kind: 'visit', at: at + VISIT_DELAY });
    },
    /** "Keep playing", Escape, or the sign-up opened from the card: back RETURN_DELAY later */
    dismiss(now) {
      if (!visible) return;
      visible = false;
      suspended = false;
      take({ kind: 'return', at: now + RETURN_DELAY });
    },
    /** the page signed in: never again on this page */
    signedIn() { gone = true; pending = null; visible = false; suspended = false; },
    tick(now, { eligible = false, calm = false, cardOpen = false } = {}) {
      if (gone) return null;
      if (!eligible) {
        if (visible && !suspended) { suspended = true; return 'hide'; }
        return null;
      }
      if (suspended) {
        if (!calm || cardOpen) return null; // back only into a calm moment, never over an open card
        suspended = false;
        return 'resume';
      }
      if (visible || !pending) return null;
      if (rec.n >= MAX_SHOWS) { pending = null; return null; }
      let due;
      if (pending.kind === 'first') {
        if (cardOpen) pending.sawCard = true;
        due = pending.sawCard ? !cardOpen : now >= pending.at + FIRST_DELAY;
      } else {
        due = now >= pending.at;
      }
      if (!due || !calm || cardOpen) return null;
      if (rec.last && now - rec.last < GAP && now >= rec.last) return null;
      rec.n += 1;
      rec.last = now;
      writeRec(storage, rec);
      pending = null;
      visible = true;
      return 'show';
    },
    get visible() { return visible && !suspended; },
    get gone() { return gone; },
    get pending() { return pending ? { ...pending } : null; },
    get shows() { return rec.n; },
  };
}

const safeStorage = (name) => { try { return globalThis[name] || null; } catch { return null; } };
const isTypingEl = (t) => !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
const MOUNTED = new Set(['broom', 'horse', 'bike']);

/**
 * The card. deps (from src/mmo/index.js): api, engine, hud, layer (.mmo-layer), on() (a play-first visitor's first
 * chapter is live), cardOpen() (the Quest Complete card), windowsOpen() (MMO windows / menus), guideReady() (play has
 * started: the tutorial is over). It listens to the year client itself (api.academics, which may come later): a
 * year_reward of a first-chapter quest is the first reward; a year state that already has one when play starts on this
 * page is a later visit. Returns { reward(), visit(), update(), el, scheduler }.
 */
export function mountSavePrompt({ api, engine, hud, layer, on = () => false, cardOpen = () => false, windowsOpen = () => false, guideReady = () => true, now = () => Date.now(), storage = safeStorage('sessionStorage'), interval = 1000 } = {}) {
  const net = () => engine?.net || api?.net || null;
  const scheduler = createSaveScheduler({ storage });
  if (!layer || typeof document === 'undefined') return { scheduler, reward() {}, visit() {}, update() {}, el: null };
  const el = document.createElement('section');
  el.className = 'pf-save';
  el.hidden = true;
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', SAVE_REGION_LABEL);
  el.tabIndex = -1;
  const title = document.createElement('strong');
  title.className = 'pf-save-title';
  title.textContent = SAVE_TITLE;
  const body = document.createElement('p');
  body.className = 'pf-save-body';
  const acts = document.createElement('div');
  acts.className = 'pf-save-acts';
  const go = document.createElement('button');
  go.type = 'button';
  go.className = 'pf-save-btn is-primary';
  const later = document.createElement('button');
  later.type = 'button';
  later.className = 'pf-save-btn';
  later.textContent = KEEP_PLAYING_LABEL;
  acts.append(go, later);
  el.append(title, body, acts);
  layer.append(el);

  const hide = () => { el.hidden = true; el.classList.remove('is-show'); };
  const dismiss = () => { scheduler.dismiss(now()); hide(); };
  go.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); dismiss(); openEnroll(api, hud); });
  later.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); dismiss(); });
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismiss(); } });
  el.addEventListener('pointerdown', (e) => e.stopPropagation());

  function numbers() {
    let level = null, silver = null;
    try { const st = api?.academics?.getState?.(); if (st?.online && Number.isInteger(st.level)) level = st.level; } catch { /* unknown */ }
    try { const s = api?.econ?.state; if (s && Number.isFinite(Number(s.silver))) silver = Number(s.silver); } catch { /* unknown */ }
    return { level, silver };
  }
  function fill() {
    const n = net();
    body.textContent = saveBody(n, numbers());
    go.textContent = saveLabel(n);
  }
  function calm() {
    if (!engine?.playing || hud?.isVisible === false || !guideReady()) return false;
    const ob = api?.onboard || engine?.onboard;
    if (ob?.tutorial?.active === true || ob?.modalOpen) return false;
    if (MOUNTED.has(engine?.player?.mode)) return false;
    if (windowsOpen()) return false;
    const root = hud?.el;
    if (root?.matches?.('.has-modal, .has-dlg, .chat-typing, .calm-menu-open')) return false;
    if (isTypingEl(document.activeElement)) return false;
    if (document.querySelector?.('.dlg:not([hidden]), .modal:not([hidden])')) return false;
    try { if (api?.academics?.getState?.()?.activeClass) return false; } catch { /* no class known */ }
    return true;
  }
  const signedIn = () => !!net()?.auth?.account;
  const live = () => !!on() && visitorPlays(net());
  let acadBound = null, playAt = 0, visitChecked = false;
  function bindAcad() {
    const acad = api?.academics;
    if (!acad?.on || acad === acadBound) return;
    acadBound = acad;
    acad.on('reward', (m) => { if (m?.kind === 'quest' && isPlayFirstQuest(m.id) && live()) scheduler.reward(now()); });
  }
  // a later visit: the first year state of this page's play already has a first-chapter quest done (paid before)
  function checkVisit() {
    if (visitChecked || !live() || !engine?.playing || !guideReady()) return;
    if (!playAt) playAt = now();
    let st = null;
    try { st = api?.academics?.getState?.() || null; } catch { st = null; }
    if (!st?.online) return;
    visitChecked = true;
    if (Array.isArray(st.questsDone) && st.questsDone.some((id) => isPlayFirstQuest(id))) scheduler.visit(playAt);
  }
  // the HUD knows a play-first visitor is playing (prompt.css: on a phone the Visitor chip steps aside for the tracker)
  const mark = (v) => { try { hud?.el?.classList?.toggle('pf-visitor', !!v); } catch { /* no HUD element */ } };
  function update() {
    const eligible = live();
    mark(eligible);
    if (scheduler.gone) return;
    if (signedIn()) { scheduler.signedIn(); hide(); return; }
    bindAcad();
    checkVisit();
    const r = scheduler.tick(now(), { eligible, calm: eligible && calm(), cardOpen: !!cardOpen() });
    if (r === 'hide') hide();
    else if (r === 'resume') { fill(); el.hidden = false; }
    else if (r === 'show') {
      fill();
      el.hidden = false;
      el.classList.remove('is-show');
      void el.offsetWidth;
      el.classList.add('is-show');
      funnelMark('save_prompt');
    }
  }
  net()?.on?.('auth', () => update());
  const timer = setInterval(update, interval);
  try { timer?.unref?.(); } catch { /* a browser's timer id */ } // never keeps node (tests) alive
  return {
    el, scheduler, update,
    reward() { scheduler.reward(now()); },
    visit(at = now()) { scheduler.visit(at); },
    dispose() { clearInterval(timer); mark(false); el.remove(); },
  };
}
