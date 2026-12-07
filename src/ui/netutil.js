// Helpers for talking to api.net (the C1 net object) without ever assuming it exists.
// api.net is null until the engine is loaded and is a stub with state 'off' when no server is configured.

/** net.on callbacks may get the payload directly or a CustomEvent: accept both. */
export const unwrap = (a) => (a && typeof Event !== 'undefined' && a instanceof Event ? a.detail : a);

export const getNet = (api) => (api && api.net) || null;

/** Is there a live shared campus? */
export function onlineNet(api) {
  const n = getNet(api);
  return n && n.state === 'online' ? n : null;
}

/** Remote players worth drawing (empty or null when offline or alone). */
export function remotePlayers(api) {
  const n = onlineNet(api);
  return n && n.players && n.players.size ? n.players : null;
}

/** Cheap change signature of the remote players: positions and count. */
export function playersSig(players) {
  if (!players) return 0;
  let s = players.size * 7.1;
  for (const q of players.values()) s += (q.x || 0) * 1.31 + (q.z || 0) * 0.77;
  return s;
}

/**
 * Event subscriptions that survive api.net being replaced (it is filled in after createUI).
 * watch.on(event, cb(payload, event)); watch.check() re-binds when api.net changed (call it every frame, it is a pointer compare).
 */
export function createNetWatch(api) {
  let bound = null, subs = [];
  const wanted = [];
  const sub = (n, ev, cb) => {
    try { const off = n.on(ev, (a) => cb(unwrap(a), ev)); if (typeof off === 'function') subs.push(off); } catch { /* net without that event */ }
  };
  function check() {
    const n = getNet(api);
    if (n === bound) return false;
    for (const off of subs) { try { off(); } catch { /* ignore */ } }
    subs = []; bound = n;
    if (n && typeof n.on === 'function') for (const [ev, cb] of wanted) sub(n, ev, cb);
    return true;
  }
  return {
    on(ev, cb) { wanted.push([ev, cb]); if (bound && typeof bound.on === 'function') sub(bound, ev, cb); },
    check,
    get net() { return bound; },
  };
}

/** Same idea for api.events (an EventTarget the engine exposes): select, follow, moveto, settings. Call check() every frame. */
export function createEventWatch(api) {
  let bound = null;
  const wanted = [];
  const listeners = [];
  function attach(t, ev, cb) { const f = (e) => cb(e && e.detail !== undefined ? e.detail : null, ev); t.addEventListener(ev, f); listeners.push([t, ev, f]); }
  function check() {
    const t = api.events || null;
    if (t === bound) return;
    for (const [tt, ev, f] of listeners) { try { tt.removeEventListener(ev, f); } catch { /* ignore */ } }
    listeners.length = 0; bound = t;
    if (t && typeof t.addEventListener === 'function') for (const [ev, cb] of wanted) attach(t, ev, cb);
  }
  return {
    on(ev, cb) { wanted.push([ev, cb]); if (bound && typeof bound.addEventListener === 'function') attach(bound, ev, cb); },
    check,
  };
}

/** Same for api.progress.on('xp'|'levelup', cb) -> unsubscribe */
export function createProgressWatch(api) {
  let bound = null, offs = [];
  const wanted = [];
  function check() {
    const p = api.progress || null;
    if (p === bound) return;
    for (const o of offs) { try { o(); } catch { /* ignore */ } }
    offs = []; bound = p;
    if (p && typeof p.on === 'function') for (const [ev, cb] of wanted) { const o = p.on(ev, cb); if (typeof o === 'function') offs.push(o); }
  }
  return { on(ev, cb) { wanted.push([ev, cb]); if (bound && typeof bound.on === 'function') { const o = bound.on(ev, cb); if (typeof o === 'function') offs.push(o); } }, check };
}
