// Small flat SVG pictures for the things to find (UI only; the 3D versions live in src/hunt/art.js).
// A silhouette is the same picture drawn as one flat shape: CSS `.is-sil` turns every fill into a dim solid, so nothing is given away.
const S = (body) => `<svg viewBox="0 0 32 32" width="1em" height="1em" aria-hidden="true" focusable="false">${body}</svg>`;

const KIND_SVG = {
  leaf: S('<path d="M5 26C4 12 14 4 27 5c1 12-6 22-18 21z" fill="#e0722f"/><path d="M5 26c6-8 11-13 19-18" stroke="#f6c07a" stroke-width="1.6" fill="none" stroke-linecap="round"/><path d="M5 27l-2 3" stroke="#8a4a1c" stroke-width="2" stroke-linecap="round"/>'),
  pebble: S('<path d="M4 20c0-7 7-12 15-11 6 1 9 5 9 10 0 5-6 7-12 7S4 25 4 20z" fill="#8c98a8"/><path d="M9 17c1-3 4-5 8-5" stroke="#d3dbe6" stroke-width="2" fill="none" stroke-linecap="round" opacity=".8"/>'),
  cone: S('<path d="M16 3c6 3 9 9 8 16-1 6-4 10-8 10s-7-4-8-10C7 12 10 6 16 3z" fill="#8a5a33"/><path d="M9 14c4 2 10 2 14 0M9 19c4 2 10 2 14 0M11 24c3 1.5 7 1.5 10 0M12 9c2 1 6 1 8 0" stroke="#c99a68" stroke-width="1.6" fill="none" stroke-linecap="round"/>'),
  crane: S('<path d="M3 13l11 3 14-11-6 15-8 2z" fill="#f4f1ea"/><path d="M14 16l8 6-6 1z" fill="#d6d1c4"/><path d="M3 13l7-1 4 4z" fill="#e7a8b6"/><path d="M14 16l14-11" stroke="#b9b3a3" stroke-width="1" fill="none"/>'),
  feather: S('<path d="M26 4C14 5 7 13 7 22l2 4c8 0 17-8 17-22z" fill="#c9d3e0"/><path d="M26 4C18 11 12 18 6 28" stroke="#7d8a9c" stroke-width="1.6" fill="none" stroke-linecap="round"/><path d="M15 12l5 2M12 16l6 2M10 20l5 2" stroke="#f3f6fb" stroke-width="1.4" stroke-linecap="round"/>'),
  lens: S('<circle cx="15" cy="16" r="10" fill="#6b79d6"/><circle cx="15" cy="16" r="10" fill="none" stroke="#c9d1ff" stroke-width="2.4"/><path d="M9 13c1-3 4-5 7-5" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round" opacity=".85"/><path d="M25 5l1 3 3 1-3 1-1 3-1-3-3-1 3-1z" fill="#ffe6a3"/>'),
  compass: S('<circle cx="16" cy="16" r="12" fill="#b9892f"/><circle cx="16" cy="16" r="9" fill="#f3e6c3"/><path d="M16 7l3 9-3 9-3-9z" fill="#c0392b"/><path d="M16 25l-3-9h6z" fill="#44505f"/><circle cx="16" cy="16" r="1.6" fill="#b9892f"/>'),
  postcard: S('<rect x="3" y="7" width="26" height="18" rx="2.5" fill="#f1e6cf"/><rect x="21" y="10" width="5" height="6" rx="1" fill="#c0603a"/><path d="M6 13h11M6 17h11M6 21h8" stroke="#a89878" stroke-width="1.5" stroke-linecap="round"/><path d="M21 20h5" stroke="#a89878" stroke-width="1.5" stroke-linecap="round"/>'),
};
// one charm shape for every set piece, tinted per set
const SET_TINT = { quad: '#4f86e0', lake: '#2fa7a0', hill: '#8aa65a', arts: '#c25a9a', fields: '#d9a63a' };
const setPiece = (c) => S(`<path d="M16 3l11 8-4 15H9L5 11z" fill="${c}"/><path d="M16 3l4 10H12z" fill="#fff" opacity=".35"/><path d="M5 11h22M12 13l-3 13M20 13l3 13" stroke="#fff" stroke-width="1.2" opacity=".45" fill="none"/>`);

export function kindIcon(kind) { return KIND_SVG[kind] || KIND_SVG.leaf; }
export function setIcon(setId) { return setPiece(SET_TINT[setId] || '#8aa0c0'); }
/** silhouette: the same picture, flattened by CSS (.is-sil). Pieces all share the charm outline. */
export function silhouetteIcon(kindOrSet, isSet) { return isSet ? setPiece('#000') : (KIND_SVG[kindOrSet] || KIND_SVG.leaf); }
export const setTint = (id) => SET_TINT[id] || '#8aa0c0';

export const HUNT_ICONS = {
  bag: '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 8V6.5A3.5 3.5 0 0 1 10.5 3h3A3.5 3.5 0 0 1 17 6.5V8"/><path d="M5.5 8h13l1.2 11a2 2 0 0 1-2 2.2H6.3a2 2 0 0 1-2-2.2z"/><path d="M9 12.5h6"/></svg>',
  help: '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.3 9.4a2.8 2.8 0 0 1 5.4.9c0 1.9-2.7 2.3-2.7 4"/><path d="M12 17.3h.01"/></svg>',
  lock: '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9.5" rx="2.2"/><path d="M8.2 11V8.2a3.8 3.8 0 0 1 7.6 0V11"/></svg>',
  list: '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.5 6.5H20M8.5 12H20M8.5 17.5H20"/><path d="M4 6.5h.01M4 12h.01M4 17.5h.01"/></svg>',
};
