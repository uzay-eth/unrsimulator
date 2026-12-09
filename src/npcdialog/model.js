// The conversation box, without the page: what is open, which page shows, what a key or a choice does, and when a
// player has walked away. No DOM and no three.js here, so this file runs under `node --test`. The view is index.js.

export const MAX_CHOICES = 9;
/** Walking this far from where the player stood when the box opened closes it. */
export const LEAVE_FROM_START_M = 7;
/** Walking this far from the person (conversation.at) closes it. */
export const LEAVE_FROM_PERSON_M = 9;

const isObj = (v) => v !== null && typeof v === 'object';
const str = (v) => (typeof v === 'string' ? v : '');
const isThenable = (v) => isObj(v) && typeof v.then === 'function';

/** True for something a choice may return to show next: an object with text or choices. */
export function isPage(v) {
  return isObj(v) && !isThenable(v) && (typeof v.text === 'string' || Array.isArray(v.choices));
}

function normalizeCard(card) {
  if (!isObj(card)) return null;
  const rows = [];
  for (const r of Array.isArray(card.rows) ? card.rows : []) {
    if (Array.isArray(r) && r.length >= 2 && str(r[0]) && r[1] != null) rows.push([str(r[0]), String(r[1])]);
  }
  const stars = Number.isFinite(card.stars) ? Math.max(0, Math.min(5, Math.round(card.stars))) : null;
  const out = { kicker: str(card.kicker), title: str(card.title), text: str(card.text), stars, rows };
  return out.kicker || out.title || out.text || out.stars != null || rows.length ? out : null;
}

/**
 * A page as the box shows it: { text, card, choices }. Choices without a label are dropped, at most nine are kept,
 * and a page left with none gets a single "Goodbye", so the box never shows a page with no way out.
 */
export function normalizePage(page) {
  if (!isPage(page)) return null;
  const choices = [];
  for (const c of Array.isArray(page.choices) ? page.choices : []) {
    if (!isObj(c) || !str(c.label).trim()) continue;
    choices.push({ label: str(c.label), sub: str(c.sub), run: typeof c.run === 'function' ? c.run : null });
    if (choices.length === MAX_CHOICES) break;
  }
  if (!choices.length) choices.push({ label: 'Goodbye', sub: '', run: null });
  return { text: str(page.text), card: normalizeCard(page.card), choices };
}

const finitePos = (p) => (isObj(p) && Number.isFinite(p.x) && Number.isFinite(p.z) ? { x: p.x, z: p.z } : null);

/**
 * createDialogModel({ onChange, onError }) -> the state of the one box.
 *   open(conversation, playerPos?) -> boolean     conversation: { id, name, title?, look?, tint?, at?: { x, z }, page }
 *   close()
 *   choose(i) -> boolean                          runs choice i of the page on show
 *   key(e) -> boolean                             e: { key, code, ctrlKey, metaKey, altKey, inField }; true = the box used it
 *   moved(playerPos) -> boolean                   true = the player walked away and the box closed
 * onChange(model) is called after every change of what the box shows. A choice's run() returns the next page, or
 * anything else (null, undefined, true) to close. It may return a promise of the same; the box then keeps its page
 * until the promise settles. A run() that throws or rejects leaves the page as it is.
 */
export function createDialogModel({ onChange = null, onError = null } = {}) {
  let conv = null, page = null, focus = -1, start = null, serial = 0;
  const changed = () => { if (typeof onChange === 'function') onChange(api); };
  const fail = (err) => { if (typeof onError === 'function') onError(err); };

  function show(next) {
    const p = normalizePage(next);
    if (!p) { close(); return; }
    page = p; focus = -1; changed();
  }
  function close() {
    if (!conv) return;
    conv = null; page = null; focus = -1; start = null; serial++;
    changed();
  }
  function settle(token, value) {
    if (token !== serial) return; // the box was closed or opened on someone else meanwhile
    if (isPage(value)) show(value); else close();
  }

  const api = {
    get isOpen() { return !!conv; },
    get conversation() { return conv; },
    get page() { return page; },
    get focus() { return focus; },

    open(conversation, playerPos = null) {
      if (!isObj(conversation)) return false;
      const first = normalizePage(conversation.page);
      if (!first) return false;
      serial++;
      conv = { id: conversation.id ?? null, name: str(conversation.name), title: str(conversation.title), look: isObj(conversation.look) ? conversation.look : null,
        tint: str(conversation.tint), at: finitePos(conversation.at) };
      start = finitePos(playerPos);
      page = first; focus = -1;
      changed();
      return true;
    },
    close,

    choose(i) {
      if (!conv || !page) return false;
      const c = page.choices[i];
      if (!c) return false;
      if (!c.run) { close(); return true; }
      // every choice takes a new number: an answer that arrives late, after the player chose something else on this
      // page or went on to another page, is dropped
      const token = ++serial;
      try {
        const out = c.run();
        if (isThenable(out)) { out.then((v) => { try { settle(token, v); } catch (err) { fail(err); } }, (err) => fail(err)); return true; }
        settle(token, out);
      } catch (err) { fail(err); } // run() threw, or returned something no page can be made of: the page stays
      return true;
    },

    key(e) {
      if (!conv || !page || !isObj(e) || e.ctrlKey || e.metaKey || e.altKey || e.inField) return false;
      const k = e.key, n = page.choices.length;
      if (k === 'Escape') { close(); return true; }
      // E is the game's Talk key: kept while the box is open, so it does not start the same talk again. The game reads
      // the key's place on the keyboard (code KeyE), so the box does too; the letter only when there is no code
      if (e.code ? e.code === 'KeyE' : (k === 'e' || k === 'E')) return true;
      // a key held down repeats: a repeat is kept but chooses nothing, so one long press cannot answer the next page too
      if (typeof k === 'string' && /^[1-9]$/.test(k)) { if (Number(k) <= n) { if (!e.repeat) api.choose(Number(k) - 1); return true; } return false; }
      if (k === 'ArrowDown' || k === 'ArrowUp') { focus = focus < 0 ? (k === 'ArrowDown' ? 0 : n - 1) : (focus + (k === 'ArrowDown' ? 1 : n - 1)) % n; changed(); return true; }
      // Enter and Space run the focused choice. Without a focus they are still kept: Enter would otherwise put the
      // cursor in the chat line and Space would jump
      if (k === 'Enter' || k === ' ' || k === 'Spacebar' || e.code === 'Space') { if (focus >= 0 && !e.repeat) api.choose(focus); return true; }
      return false;
    },

    moved(playerPos) {
      const p = finitePos(playerPos);
      if (!conv || !p) return false;
      const farFromStart = start && Math.hypot(p.x - start.x, p.z - start.z) > LEAVE_FROM_START_M;
      const farFromPerson = conv.at && Math.hypot(p.x - conv.at.x, p.z - conv.at.z) > LEAVE_FROM_PERSON_M;
      if (!farFromStart && !farFromPerson) return false;
      close();
      return true;
    },
  };
  return api;
}
