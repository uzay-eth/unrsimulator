// Small DOM and formatting helpers shared by the UI modules.

export function h(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

/** 14.5 -> "2:30 PM" */
export function fmtTime(hours) {
  const total = Math.round((((hours % 24) + 24) % 24) * 60) % 1440;
  const hh = Math.floor(total / 60), mm = total % 60;
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return h12 + ':' + String(mm).padStart(2, '0') + ' ' + (hh >= 12 ? 'PM' : 'AM');
}

export function cssHex(n) {
  return typeof n === 'string' ? n : '#' + (n >>> 0).toString(16).padStart(6, '0').slice(-6);
}

export function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

export function storageGet(key) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
export function storageSet(key, val) {
  try { window.localStorage.setItem(key, val); } catch { /* private mode, quota: ignore */ }
}

export function tempText(c) {
  if (typeof c !== 'number' || !isFinite(c)) return '';
  return Math.round(c * 9 / 5 + 32) + '°F';
}

/** Keep key presses inside a text field away from the game. */
export function isolateKeys(input) {
  for (const t of ['keydown', 'keyup', 'keypress']) input.addEventListener(t, (e) => e.stopPropagation());
}

/** Buttons in the HUD must not keep focus (Space would re-press them while jumping). */
export function noStickyFocus(btn) {
  btn.addEventListener('click', () => { btn.blur(); });
  return btn;
}

/** External link that opens in a new tab safely without triggering game click/move handlers or keeping focus. */
export function externalLink(label, href, cls = '') {
  const a = h('a', cls, label);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  const stop = (e) => { e.stopPropagation(); };
  a.addEventListener('pointerdown', stop);
  a.addEventListener('pointerup', stop);
  a.addEventListener('mousedown', stop);
  a.addEventListener('click', (e) => { e.stopPropagation(); a.blur(); });
  return a;
}

import { DISCLAIMER } from '../config.js';
/** Credits (without the disclaimer line) and the disclaimer text. */
export function creditInfo(api) {
  const disclaimer = api.disclaimer || DISCLAIMER;
  const credits = (api.credits || []).filter((c) => c && c !== disclaimer && !/^independent fan project/i.test(c));
  return { credits, disclaimer };
}
