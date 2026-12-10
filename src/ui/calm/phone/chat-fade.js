// Phone HUD, item 3 (docs/designs/phone-hud.md): on a phone each line of the resting chat (the MOBA box's floating feed,
// or the phone strip inside the folded bar) is readable for 4 s after it arrives, then fades over 0.4 s and takes no
// room. The Chat pill stays; the panel's log is never touched, so opening it shows every line; unread counts are
// chat.js's own and are not read or changed here.
// chat.js re-renders these lines by clearing the container and appending new nodes, so a line's clock is keyed by what
// the line says (its author's id and its text, with the n-th repeat of the same words counted apart), never by its DOM
// node: a re-render keeps the clock, a new line starts its own. Applied from outside chat.js with a MutationObserver
// (classes only; density.css draws them), before the next paint.
export const CHAT_HOLD_MS = 4000;
export const CHAT_FADE_MS = 400;
const FORGET_MS = 120000; // a key that has not been on screen for this long is forgotten

/** The state of a line first seen at `seenAt`, at `now` (ms): 'shown' until hold, then 'fading' for fadeMs (no fade
 *  with reduced motion: straight to 'gone'), then 'gone'. A line with no time yet is 'shown'. Pure. */
export function lineState(seenAt, now, { holdMs = CHAT_HOLD_MS, fadeMs = CHAT_FADE_MS, reduced = false } = {}) {
  if (!Number.isFinite(seenAt) || !Number.isFinite(now)) return 'shown';
  const age = now - seenAt;
  if (age < holdMs) return 'shown';
  if (!reduced && age < holdMs + fadeMs) return 'fading';
  return 'gone';
}

/** Keys for a list of lines given as their identity strings, oldest first: the n-th repeat of the same identity gets
 *  '#n', so two equal lines keep separate clocks and a re-render gives every line the key it had. Pure. */
export function lineKeys(ids) {
  const seen = new Map(), out = [];
  for (const id of ids) { const n = seen.get(id) || 0; seen.set(id, n + 1); out.push(id + '#' + n); }
  return out;
}

/** A clock of first sightings: `stamp(keys, now)` gives each key its first-seen time (kept across calls: a re-render
 *  does not restart it; a key not seen before starts now) and returns the times in order. Keys missing for
 *  `forgetMs` are dropped. */
export function createLineClock({ forgetMs = FORGET_MS } = {}) {
  const first = new Map(), last = new Map();
  return {
    stamp(keys, now) {
      const out = [];
      for (const k of keys) {
        if (!first.has(k)) first.set(k, now);
        last.set(k, now);
        out.push(first.get(k));
      }
      for (const [k, t] of last) if (now - t > forgetMs) { last.delete(k); first.delete(k); }
      return out;
    },
    get size() { return first.size; },
  };
}

// the line's identity: who said it (data-pid, when the line has one) and everything it shows
const lineId = (el) => (el.getAttribute('data-pid') || '') + '|' + (el.textContent || '');
const LINES = '.chat-line:not(.chat-strip-empty)';

export function installChatFade(ctx) {
  const { api, hud } = ctx || {};
  const root = hud && hud.el;
  if (!api || !api.isMobile || !root || typeof document === 'undefined') return null;
  const clock = createLineClock();
  const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const now = () => performance.now();
  let containers = [];

  function apply() {
    const t = now(), reduced = !!(mq && mq.matches);
    for (const c of containers) {
      const lines = [...c.querySelectorAll(':scope > ' + LINES)];
      if (!lines.length) continue;
      const times = clock.stamp(lineKeys(lines.map(lineId)), t);
      for (let i = 0; i < lines.length; i++) {
        const s = lineState(times[i], t, { reduced });
        const el = lines[i];
        if (el.classList.contains('ph-line-fading') !== (s === 'fading')) el.classList.toggle('ph-line-fading', s === 'fading');
        if (el.classList.contains('ph-line-gone') !== (s === 'gone')) el.classList.toggle('ph-line-gone', s === 'gone');
      }
    }
  }
  const mo = new MutationObserver(() => apply());
  function find() {
    const found = [...root.querySelectorAll('.chat .chat-feed, .chat .chat-strip')];
    for (const c of found) if (!containers.includes(c)) mo.observe(c, { childList: true });
    containers = found;
  }
  find();
  apply();
  let acc = 0;
  return {
    clock,
    update(dt) {
      acc -= dt;
      if (acc <= 0) { acc = 1; find(); } // the chat mounts after the HUD
      apply(); // a dozen lines at most: their times advance every frame
    },
  };
}
