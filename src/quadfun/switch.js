// Feature switch for Quad Attractions (Photo Booth, Claw Machine, Reno Food Truck, Street Busker).
// Compiled into dist only while VITE_QUAD_FUN=1 (vite.config.js strips // @quadfun lines otherwise).
// ?quadfun=0 / ?quadfun=off disables for one page; ?quadfun=1 enables on a dev server.

export function quadFunOn(params, env = import.meta.env) {
  const p = params instanceof URLSearchParams
    ? params
    : (typeof location !== 'undefined' ? new URLSearchParams(location.search) : null);
  if (p) {
    const q = String(p.get('quadfun') ?? '').trim().toLowerCase();
    if (q === '0' || q === 'off' || q === 'false') return false;
    if (q === '1' || q === 'on' || q === 'true') return true;
  }
  return String(env?.VITE_QUAD_FUN ?? '') === '1';
}

/** True during a PvP snowball duel (src/snow/system.js activeDuel) or an active class mini-game (.cg-modal). */
export function isCompetitiveMode(api, doc = globalThis.document) {
  if (api?.snow?.activeDuel) return true;
  if (doc?.querySelector?.('.cg-modal:not([hidden])')) return true;
  return false;
}
