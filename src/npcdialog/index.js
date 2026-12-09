// The conversation box: who is speaking (a portrait, a name, a title), what they say, an optional card, and a
// numbered list of choices. One box per page, for every character and every module. How to use it: README.md here.
//   openNpcDialog(conversation) / closeNpcDialog() / npcDialogOpen()
// The box mounts itself the first time it is opened, where src/main.js said it lives (host.js).
// This file is the view; what the box does is in model.js. All text goes in as textContent, never as HTML.
import './npcdialog.css';
import { createDialogModel } from './model.js';
import { portrait } from './portrait.js';
import { setKeyClaim, npcDialogHost } from './host.js';

const WATCH_MS = 250; // how often an open box checks whether the player has walked away

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

let box = null; // the one mounted box: { root, model, ... }

function build(root, { isMobile = false, getPlayer = null } = {}) {
  const sec = el('section', 'npcdlg'); sec.hidden = true; sec.setAttribute('role', 'dialog'); sec.setAttribute('aria-labelledby', 'npcdlg-name');
  if (isMobile) sec.classList.add('is-touch');
  const head = el('header', 'npcdlg-head'), pic = el('div', 'npcdlg-portrait'), idc = el('div', 'npcdlg-id');
  const nameEl = el('div', 'npcdlg-name'); nameEl.id = 'npcdlg-name';
  const titleEl = el('div', 'npcdlg-title');
  const x = el('button', 'npcdlg-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close');
  idc.append(nameEl, titleEl); head.append(pic, idc, x);
  const scroll = el('div', 'npcdlg-scroll'), text = el('p', 'npcdlg-text'), card = el('div', 'npcdlg-card');
  scroll.append(text, card);
  const list = el('ol', 'npcdlg-choices');
  const foot = el('footer', 'npcdlg-foot'); foot.hidden = !!isMobile;
  sec.append(head, scroll, list, foot);
  root.appendChild(sec);

  let shownConv = null, shownPage = null, watch = 0, disposed = false;
  const playerPos = () => { try { const p = getPlayer?.(); return p && Number.isFinite(p.x) && Number.isFinite(p.z) ? { x: p.x, z: p.z } : null; } catch { return null; } };

  function fillCard(c) {
    card.textContent = ''; card.hidden = !c;
    if (!c) return;
    if (c.kicker) card.append(el('div', 'npcdlg-card-kicker', c.kicker));
    if (c.title) card.append(el('div', 'npcdlg-card-title', c.title));
    if (c.stars != null) {
      const st = el('div', 'npcdlg-card-stars'); st.setAttribute('role', 'img'); st.setAttribute('aria-label', `${c.stars} of 5 stars`);
      for (let i = 0; i < 5; i++) st.append(el('i', i < c.stars ? 'is-on' : ''));
      card.append(st);
    }
    if (c.text) card.append(el('p', 'npcdlg-card-text', c.text));
    for (const [k, v] of c.rows) { const r = el('div', 'npcdlg-card-row'); r.append(el('span', 'npcdlg-card-k', k), el('span', 'npcdlg-card-v', v)); card.append(r); }
  }
  function fillPage(page) {
    text.textContent = page.text; text.hidden = !page.text;
    fillCard(page.card);
    scroll.hidden = !page.text && !page.card;
    list.textContent = '';
    page.choices.forEach((ch, i) => {
      const li = el('li'), b = el('button', 'npcdlg-choice'); b.type = 'button';
      const words = el('span', 'npcdlg-words'); words.append(el('span', 'npcdlg-lab', ch.label));
      if (ch.sub) words.append(el('span', 'npcdlg-sub', ch.sub));
      b.append(el('span', 'npcdlg-num', String(i + 1)), words);
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); model.choose(i); });
      li.append(b); list.append(li);
    });
    const n = page.choices.length;
    foot.textContent = `${n > 1 ? `1–${n}` : '1'} choose · Esc close`;
    scroll.scrollTop = 0; list.scrollTop = 0;
  }
  function render(m) {
    if (disposed) return;
    if (!m.isOpen) {
      sec.hidden = true; root.classList.remove('npcdlg-open');
      shownConv = null; shownPage = null;
      if (watch) { clearInterval(watch); watch = 0; }
      setKeyClaim(null);
      return;
    }
    const conv = m.conversation;
    // Only a conversation that starts shows the box. If another screen hid it since (the "session replaced" page
    // hides everything), a later page of the same conversation, such as an answer that was still on its way, must
    // not bring it back: the conversation is over
    if (conv === shownConv && sec.hidden) { model.close(); return; }
    if (conv !== shownConv) {
      shownConv = conv;
      nameEl.textContent = conv.name; titleEl.textContent = conv.title; titleEl.hidden = !conv.title;
      pic.textContent = ''; pic.append(portrait(conv.look || {}, conv.tint || undefined));
    }
    if (m.page !== shownPage) { shownPage = m.page; fillPage(m.page); }
    if (sec.hidden) { sec.hidden = false; root.classList.add('npcdlg-open'); }
    if (m.focus >= 0) list.querySelectorAll('.npcdlg-choice')[m.focus]?.focus({ preventScroll: false });
    setKeyClaim(onKey);
    if (!watch) watch = setInterval(() => { if (sec.hidden) model.close(); else model.moved(playerPos()); }, WATCH_MS);
  }
  const model = createDialogModel({ onChange: render, onError: (err) => console.error('[npcdialog] choice', err) });

  function onKey(e) {
    // another screen hid the box without closing it (the "session replaced" page hides everything): the conversation
    // is over, and its keys belong to that screen
    if (sec.hidden) { model.close(); return false; }
    const a = document.activeElement, tag = a?.tagName;
    const inField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!a?.isContentEditable;
    // Enter or Space on a button of the box that has the keyboard focus (reached with Tab) presses that button
    if ((e.key === 'Enter' || e.key === ' ' || e.code === 'Space') && a && sec.contains(a) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const i = a === x ? -1 : [...list.querySelectorAll('.npcdlg-choice')].indexOf(a);
      if (a === x || i >= 0) { if (!e.repeat) { if (a === x) model.close(); else model.choose(i); } return true; }
    }
    return model.key({ key: e.key, code: e.code, repeat: !!e.repeat, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, inField });
  }
  x.addEventListener('click', (e) => { e.stopPropagation(); model.close(); });
  // what happens inside the box stays there: no click-to-walk, no camera drag, no zoom behind it
  for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click', 'dblclick', 'contextmenu', 'wheel']) sec.addEventListener(t, (e) => e.stopPropagation(), { passive: true });

  return {
    root, el: sec, model,
    open(conversation) { return model.open(conversation, playerPos()); },
    dispose() {
      if (disposed) return;
      model.close(); disposed = true;
      if (watch) { clearInterval(watch); watch = 0; }
      setKeyClaim(null);
      sec.remove(); root.classList.remove('npcdlg-open');
    },
  };
}

/**
 * Mount the box now, on a given root (tools and tests; the game mounts it through host.js on first use). Later
 * calls return the same box and change nothing.
 * root: the interface root (the element the HUD lives in). isMobile: touch layout. getPlayer(): -> { x, z } or null.
 * -> { el, open(conversation), close(), choose(i), isOpen, who, dispose() }
 */
export function mountNpcDialog(root, opts = {}) {
  if (!box) {
    if (!root || typeof root.appendChild !== 'function') throw new TypeError('mountNpcDialog: a root element is needed');
    box = build(root, opts);
  }
  return handle;
}
/** The handle of the box, mounting it if needed (null where there is no page). */
export function npcDialog() { return ensure() ? handle : null; }

function ensure() {
  if (box) return box;
  const h = npcDialogHost();
  if (h) { box = build(h.root, h); return box; }
  if (typeof document === 'undefined') return null;
  const root = document.getElementById('ui') || document.body;
  if (!root) return null;
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  box = build(root, { isMobile: coarse });
  return box;
}

/** Open the box on a conversation (it replaces whatever the box shows). -> false when the conversation has no page. */
export function openNpcDialog(conversation) { const b = ensure(); return b ? b.open(conversation) : false; }
export function closeNpcDialog() { box?.model.close(); }
export function npcDialogOpen() { return !!box?.model.isOpen; }

const handle = {
  get el() { return box?.el || null; },
  open: openNpcDialog,
  close: closeNpcDialog,
  /** run choice i of the page on show (tests and tools; a player clicks or presses a number) */
  choose(i) { return box ? box.model.choose(i) : false; },
  get isOpen() { return npcDialogOpen(); },
  /** the id of the conversation on show, or null */
  get who() { return box?.model.conversation?.id ?? null; },
  dispose() { box?.dispose(); box = null; },
};
