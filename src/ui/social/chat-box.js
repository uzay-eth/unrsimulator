// Wave 3 MOBA-behaved chat box switch and pure helpers (off by default: VITE_CHAT_BOX=1).
// Kept out of src/config.js to stay conflict-free with other Wave 3 lanes.
// Behavior inspired by modern MOBA chat boxes (Enter opens/focuses, Enter sends and returns
// control, Esc closes cleanly, recent lines float briefly with pointer pass-through then fade,
// full scrollable history on open), styled in UNR Simulator's own Calm Glass and Ornate themes.

export const CHAT_BOX = !!(import.meta.env && import.meta.env.VITE_CHAT_BOX === '1');

export const FADE_HOLD_MS = 9000;
export const FADE_DUR_MS = 1500;
export const FADE_TOTAL_MS = FADE_HOLD_MS + FADE_DUR_MS;
export const PASSIVE_MAX_DESKTOP = 6;
export const PASSIVE_MAX_MOBILE = 3;

export const MUTE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>';
export const MUTED_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M22 9l-6 6M16 9l6 6"/></svg>';

/** Opacity (0..1) of a passive floating line given its age in ms since arrival on this client. */
export function lineOpacity(ageMs, { holdMs = FADE_HOLD_MS, durMs = FADE_DUR_MS } = {}) {
  if (!Number.isFinite(ageMs) || ageMs < 0) return 1;
  if (ageMs <= holdMs) return 1;
  if (durMs <= 0 || ageMs >= holdMs + durMs) return 0;
  return Math.max(0, Math.min(1, 1 - (ageMs - holdMs) / durMs));
}

/**
 * Recent lines visible in the passive (closed) floating feed at `nowMs`.
 * Returns at most `max` oldest-to-newest entries `{ item, opacity, fading }`.
 */
export function passiveLines(list, nowMs, {
  max = PASSIVE_MAX_DESKTOP,
  holdMs = FADE_HOLD_MS,
  durMs = FADE_DUR_MS,
  filter = null,
} = {}) {
  if (!Array.isArray(list) || !list.length || max <= 0) return [];
  const total = holdMs + durMs;
  const out = [];
  for (let i = list.length - 1; i >= 0 && out.length < max; i--) {
    const item = list[i];
    if (!item || (filter && !filter(item))) continue;
    const seenAt = Number.isFinite(item._seenAt) ? item._seenAt : null;
    if (seenAt == null) continue;
    const age = nowMs - seenAt;
    if (age >= total) continue;
    const opacity = lineOpacity(age, { holdMs, durMs });
    if (opacity <= 0) continue;
    out.push({ item, opacity, fading: age > holdMs });
  }
  out.reverse();
  return out;
}

/** Tab label: MOBA mode uses concise All / Nearby / Whispers; switch-off keeps Campus / Nearby / Messages. */
export function tabLabel(key, moba = false) {
  if (moba) {
    if (key === 'campus') return 'All';
    if (key === 'near') return 'Nearby';
    if (key === 'messages') return 'Whispers';
  }
  if (key === 'campus') return 'Campus';
  if (key === 'near') return 'Nearby';
  if (key === 'messages') return 'Messages';
  return String(key || '');
}

/** Inline channel tag shown inside the All feed (Campus lines stay clean; Nearby & Whisper lines carry tags). */
export function mobaChannelTag(m, tab) {
  if (!m || m.sys) return '';
  if (m.ch === 'pm') return 'Whisper';
  if (tab === 'campus' && m.ch === 'near') return 'Nearby';
  return '';
}

/** Cycle public write channel on Tab when composer is empty (All <-> Nearby). */
export function nextChannelTab(current, availTabs) {
  const pub = (Array.isArray(availTabs) ? availTabs : []).filter((k) => k === 'campus' || k === 'near');
  if (pub.length < 2) return current;
  const i = pub.indexOf(current);
  return pub[(i + 1) % pub.length];
}

/** Composer placeholder for the MOBA chat box. */
export function mobaPlaceholder(tab, { online = true, convName = '', mobile = false } = {}) {
  if (!online) return 'Reconnecting...';
  if (tab === 'messages') return convName ? `Whisper ${convName}...` : 'Write a whisper...';
  if (tab === 'near') return mobile ? 'Message nearby...' : 'Message nearby... (/w name)';
  return mobile ? 'Message campus...' : 'Message campus... (/w name)';
}

/** Short channel badge text shown on the left of the MOBA composer. */
export function composerChannelBadge(tab) {
  if (tab === 'near') return 'Nearby';
  if (tab === 'messages') return 'Whisper';
  return 'All';
}
