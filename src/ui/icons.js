// Inline SVG icons (stroke = currentColor). No emoji, so nothing depends on system emoji fonts.
const svg = (body, extra = '') =>
  `<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${body}</svg>`;

export const ICONS = {
  sun: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/>'),
  moon: svg('<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>'),
  cloud: svg('<path d="M7 18h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 9.2 4.4 4.4 0 0 0 7 18z"/>'),
  partly: svg('<circle cx="8" cy="8" r="2.8"/><path d="M8 2.2v1.2M2.2 8h1.2M3.9 3.9l.9.9M12.1 3.9l-.9.9"/><path d="M9 20h8.5a3.5 3.5 0 0 0 .4-6.97A4.6 4.6 0 0 0 9.2 12.2 3.9 3.9 0 0 0 9 20z"/>'),
  rain: svg('<path d="M7 15h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 6.2 4.4 4.4 0 0 0 7 15z"/><path d="M8.5 18l-1 2.5M12.5 18l-1 2.5M16.5 18l-1 2.5"/>'),
  snow: svg('<path d="M7 14h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 5.2 4.4 4.4 0 0 0 7 14z"/><path d="M8 18h.01M12 18h.01M16 18h.01M10 21h.01M14 21h.01"/>'),
  fog: svg('<path d="M3 9h18M5 13h14M3 17h18M7 21h10"/>'),
  walk: svg('<circle cx="13" cy="4.5" r="2"/><path d="M12.5 8.5l-2.2 5 3.2 2.3.9 5.2M12.5 8.5l3.2 2.6 3 .6M10.3 13.5l-3 1.4"/>'),
  bike: svg('<circle cx="5.8" cy="16.2" r="3.6"/><circle cx="18.2" cy="16.2" r="3.6"/><path d="M5.8 16.2l4-8h5.2l3.2 8M9.8 8.2H7.8M15 8.2l-2.2 8H5.8"/>'),
  search: svg('<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 14.6a1.6 1.6 0 0 0 .3 1.8l.1.1a1.9 1.9 0 1 1-2.7 2.7l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a1.9 1.9 0 1 1-3.8 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a1.9 1.9 0 1 1-2.7-2.7l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a1.9 1.9 0 1 1 0-3.8h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a1.9 1.9 0 1 1 2.7-2.7l.1.1a1.6 1.6 0 0 0 1.8.3h0a1.6 1.6 0 0 0 1-1.5V3a1.9 1.9 0 1 1 3.8 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a1.9 1.9 0 1 1 2.7 2.7l-.1.1a1.6 1.6 0 0 0-.3 1.8v0a1.6 1.6 0 0 0 1.5 1H21a1.9 1.9 0 1 1 0 3.8h-.1a1.6 1.6 0 0 0-1.5 1z"/>'),
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6h.01"/>'),
  close: svg('<path d="M5 5l14 14M19 5L5 19"/>'),
  map: svg('<path d="M9 4L3.5 6v14L9 18l6 2 5.5-2V4L15 6z"/><path d="M9 4v14M15 6v14"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  minus: svg('<path d="M5 12h14"/>'),
  locate: svg('<circle cx="12" cy="12" r="3.5"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/>'),
  compass: svg('<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>'),
  jump: svg('<path d="M12 19V6M6 11.5L12 5.5l6 6"/>', 'stroke-width="2.4"'),
  run: svg('<path d="M6 6l6 6-6 6M13 6l6 6-6 6"/>', 'stroke-width="2.4"'),
  dice: svg('<rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="M8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01" stroke-width="2.6"/>'),
  pin: svg('<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>'),
  warn: svg('<path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.5M12 17.4h.01"/>'),
  // ---- M2: social
  users: svg('<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.6 2.7-6 6-6s6 2.4 6 6"/><circle cx="17" cy="9" r="2.5"/><path d="M16.5 14.2c3 .1 4.9 2 4.9 5"/>'),
  smile: svg('<circle cx="12" cy="12" r="9"/><path d="M8.2 14.2c1 1.6 2.3 2.4 3.8 2.4s2.8-.8 3.8-2.4M9 9.6h.01M15 9.6h.01" />'),
  chat: svg('<path d="M4 5.5h16v10.5H11l-4.5 3.8V16H4z"/>'),
  chevDown: svg('<path d="M6 9.5l6 6 6-6"/>'),
  chevUp: svg('<path d="M6 14.5l6-6 6 6"/>'),
  back: svg('<path d="M14.5 5.5L8 12l6.5 6.5"/>'),
  send: svg('<path d="M4 12l16-7.5-5.5 15-2.8-6.2z"/><path d="M11.7 13.3L20 4.5"/>'),
  more: svg('<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.2"/>'),
  flag: svg('<path d="M5.5 21V4M5.5 5h11.5l-2 4 2 4H5.5"/>'),
  block: svg('<circle cx="12" cy="12" r="9"/><path d="M5.7 5.7l12.6 12.6"/>'),
  talk: svg('<path d="M4 5h16v11H12l-4.5 3.5V16H4z"/><path d="M8 9.5h8M8 12.5h5"/>'),
  mail: svg('<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="M4 7.5l8 6 8-6"/>'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  // ---- emotes (stick figures, same stroke style as the rest)
  e_wave: svg('<path d="M8.5 13.5V6.8a1.4 1.4 0 0 1 2.8 0V11M11.3 11V5.4a1.4 1.4 0 0 1 2.8 0V11M14.1 11V6.6a1.4 1.4 0 0 1 2.8 0v7.4c0 3.8-2.4 6.8-5.9 6.8-2.6 0-4.4-1.5-5.6-3.7L4.4 12.6a1.4 1.4 0 0 1 2.4-1.4z"/><path d="M19 4.2c1 .8 1.6 1.8 1.9 3M4.2 4.4C3.4 5.4 3 6.4 2.9 7.6" />'),
  e_cheer: svg('<circle cx="12" cy="6.2" r="2.1"/><path d="M12 8.6v6.4M12 10.4L6.6 4.6M12 10.4l5.4-5.8M12 15l-3 6M12 15l3 6"/><path d="M4.2 8.2h.01M19.8 8.2h.01M3.6 3.4l1 1M20.4 3.4l-1 1" stroke-width="2.4"/>'),
  e_sit: svg('<circle cx="8.6" cy="5.4" r="2.1"/><path d="M8.6 8v6.2h7.6M16.2 14.2v6M8.6 10.4l4 2.2M3.5 20.5h17" />'),
  e_dance: svg('<circle cx="11" cy="5" r="2.1"/><path d="M11 7.4v6.6M11 9.4l5.6-4.6M11 9.4l-4.8 3.2M11 14l-4 6.4M11 14l5.4 4M19.6 14.5v-4.2l2-.6" /><circle cx="18.4" cy="14.8" r="1.3"/>'),
  e_point: svg('<circle cx="7.4" cy="5.4" r="2.1"/><path d="M7.4 8v7.2l-2.4 5.6M7.4 15.2l2.8 5.6M7.4 10.4h11.6M15.6 7l3.6 3.4-3.6 3.4" />'),
  e_shrug: svg('<circle cx="12" cy="5.8" r="2.1"/><path d="M12 8.2v6.8M12 10.2L7.4 11.6 4.6 8.2M12 10.2l4.6 1.4 2.8-3.4M12 15l-2.8 6M12 15l2.8 6"/><path d="M4.4 7.2l-1 .3M19.6 7.2l1 .3" />'),
  e_clap: svg('<path d="M9.6 7.4l-4.4 4.4a2.1 2.1 0 0 0 0 3l2.6 2.6M14.4 7.4l4.4 4.4a2.1 2.1 0 0 1 0 3l-2.6 2.6M8.8 17.2l2.6 2.6a1.5 1.5 0 0 0 2.2 0l2.6-2.6"/><path d="M12 2.8v2.4M6.4 4.4l1.2 1.8M17.6 4.4l-1.2 1.8"/>'),
  e_laugh: svg('<circle cx="12" cy="12" r="9"/><path d="M7.6 10.4q1.2-1.6 2.4 0M14 10.4q1.2-1.6 2.4 0"/><path d="M7.4 13.6h9.2a4.6 4.6 0 0 1-9.2 0z"/>'),
  // ---- part E
  horse: svg('<path d="M5 20.5l1.2-5.6C4.8 14 4 12.4 4 10.5c0-2.9 2.1-5.2 5.2-6.1L12 3l.8 2.2c3 .4 5.2 2.4 5.2 5.3 0 1.6-.6 2.6-1.4 3.4V20.5M8.6 6.2l-2 1.4M12.8 5.2l.4 3.2M16.6 13.6l-3-.8"/><path d="M5 20.5h3.2M13.6 20.5h3.4"/>'),
  sheet: svg('<rect x="4.5" y="3.5" width="15" height="17" rx="2.5"/><circle cx="12" cy="9.6" r="2.4"/><path d="M7.8 17c.5-2.3 2.2-3.6 4.2-3.6s3.7 1.3 4.2 3.6"/>'),
  star: svg('<path d="M12 3.6l2.5 5.2 5.7.8-4.1 4 1 5.7L12 16.6l-5.1 2.7 1-5.7-4.1-4 5.7-.8z"/>'),
  pennant: svg('<path d="M6 21V3.5M6 4.5l12 4.3L6 13z"/>'),
  follow: svg('<circle cx="7" cy="6.5" r="2.2"/><circle cx="16.5" cy="12.5" r="2.2"/><path d="M7 9v5.5c0 1.4 1 2.5 2.4 2.5h2.3M9.5 17l-1.8-1.8M9.5 17l-1.8 1.8M16.5 15v4"/>'),
  phrases: svg('<path d="M4 4.5h12v8H9.5L6 15.5v-3H4z"/><path d="M10 15.5h5l3 2.6v-2.6h2v-7h-3.5"/>'),
};

export function weatherIcon(weather, isNight) {
  const code = weather && typeof weather.code === 'number' ? weather.code : null;
  const label = ((weather && weather.label) || '').toLowerCase();
  if (code === null) {
    if (/snow/.test(label)) return ICONS.snow;
    if (/rain|shower|storm|drizzle/.test(label)) return ICONS.rain;
    if (/fog|mist/.test(label)) return ICONS.fog;
    if (/cloud|overcast/.test(label)) return /part|mostly clear/.test(label) ? ICONS.partly : ICONS.cloud;
    return isNight ? ICONS.moon : ICONS.sun;
  }
  if (code === 0 || code === 1) return isNight ? ICONS.moon : ICONS.sun;
  if (code === 2) return ICONS.partly;
  if (code === 3) return ICONS.cloud;
  if (code === 45 || code === 48) return ICONS.fog;
  if (code >= 71 && code <= 77 || code === 85 || code === 86) return ICONS.snow;
  if (code >= 51) return ICONS.rain;
  return ICONS.cloud;
}
