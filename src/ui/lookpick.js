// Look picker pieces for what the hunt opens: colourways 4 and 5, horse saddle cloth, banner trim (shared/hunt.js UNLOCKS).
// An opened look is a normal choice; a locked one is shown locked with the set that opens it, and cannot be picked.
// Used by the title screen customiser and the character sheet. Everything is hidden while there is no hunt (api.hunt absent).
import { h } from './util.js';
import { HUNT_ICONS } from './huntart.js';
import { huntActive, isUnlocked, lockedText, lockedShort } from './huntutil.js';

export const SADDLE_CHOICES = [[-1, 'None'], [0, 'Lakeside'], [1, 'Sagebrush'], [2, 'Silver']];
export const TRIM_CHOICES = [[0, 'None'], [1, 'Gold']];

/** the unlock id that a look value needs, or null when it is open to everyone */
export function unlockIdFor(field, v) {
  if (field === 'colorway') return v >= 4 ? 'colorway:' + v : null;
  if (field === 'saddle') return v >= 0 ? 'saddle:' + v : null;
  if (field === 'trim') return v === 1 ? 'trim:1' : null;
  return null;
}
export const isLookOpen = (api, field, v) => { const id = unlockIdFor(field, v); return !id || isUnlocked(api, id); };

/**
 * One row of choice chips. choices: [[value, label], ...]. dot: (value) => css class for a colour dot (colourway chips).
 * Returns { el, entries: [{el, value}], refresh() }. `onPick(value)` is called only for opened looks.
 */
export function buildChoiceRow(api, look, field, label, choices, { onPick, dot, chipLabel, cls } = {}) {
  const row = h('div', 'cust-row ' + (cls || '')); row.setAttribute('role', 'group'); row.setAttribute('aria-label', label); row.dataset.field = field;
  row.append(h('div', 'cust-label', label));
  const col = h('div', 'cust-col');
  const wrap = h('div', 'choice-row');
  const note = h('div', 'lock-note'); note.setAttribute('role', 'status'); note.hidden = true;
  const entries = [];
  for (const [value, text] of choices) {
    const b = h('button', 'choice look-choice'); b.type = 'button';
    if (dot) b.append(h('span', 'cw-dot ' + dot(value)));
    b.append(h('span', 'look-choice-t', chipLabel ? chipLabel(value, text) : text));
    const lockIc = h('span', 'look-lock'); lockIc.innerHTML = HUNT_ICONS.lock; b.append(lockIc);
    if (chipLabel) b.setAttribute('aria-label', label + ' ' + text);
    b.addEventListener('click', () => {
      if (!isLookOpen(api, field, value)) { const id = unlockIdFor(field, value); note.textContent = text + ': ' + lockedText(id); note.hidden = false; return; }
      note.hidden = true; if (onPick) onPick(value);
    });
    wrap.append(b); entries.push({ el: b, value, label: text });
  }
  col.append(wrap, note); row.append(col);
  function refresh() {
    const on = huntActive(api);
    let any = false;
    for (const e of entries) {
      const id = unlockIdFor(field, e.value);
      const locked = !!id && !isLookOpen(api, field, e.value);
      // while there is no hunt the chips that need an unlock are not offered at all
      e.el.hidden = !!id && !on;
      e.el.classList.toggle('is-locked', locked);
      e.el.setAttribute('aria-disabled', String(locked));
      e.el.title = locked ? lockedText(id) : '';
      const short = locked ? lockedShort(id) : '';
      if (short && short.toLowerCase() !== String(e.label || '').toLowerCase()) e.el.setAttribute('data-opens', short);
      else e.el.removeAttribute('data-opens');
      e.el.setAttribute('aria-pressed', String(e.value === look[field]));
      if (!e.el.hidden && id) any = true;
    }
    if (!entries.some((e) => !e.el.hidden && unlockIdFor(field, e.value))) note.hidden = true;
    return any;
  }
  return { el: row, entries, refresh, field };
}

/** a short signature of what is open, to notice when it changes */
export function unlockSig(api) {
  const unr = api?.net?.auth?.account && (api.net.auth.account.unrVerified === true || api.net.auth.account.verified === true) ? '1' : '0';
  if (!huntActive(api)) return 'off|' + unr;
  return (isUnlocked(api, 'trim:1') ? '1' : '0') + '|' + unr;
}
