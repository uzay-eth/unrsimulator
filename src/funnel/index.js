// Anonymous first-session funnel, client side (docs/designs/first-session-funnel.md §6). No THREE, no DOM beyond
// fetch/WebSocket/storage: runs in the browser and in Node tests (createFunnelClient with injected parts).
//
// Strictly silent unless the server says the funnel is on:
//   - same-host deployments (page and /ws on one host): GET /health {funnel: true} -> a load probe socket on /ws sends
//     funnel_open before the 3D campus loads (and funnel_fail when it cannot load: no WebGL 2, an asset error);
//   - every deployment: {t:'funnel_cfg', on: true} on the game socket -> funnel_handoff, then one funnel_ev per milestone.
// A two-port local stack (page and server on different ports) never fetches /health: it waits for funnel_cfg.
// With the funnel off nothing is sent and nothing is written to storage.
//
// Storage (only once the server has advertised the funnel; never a person's id):
//   sessionStorage unr.funnel.sid  {sid, cohortDay}             this tab's open first session (survives the sign-up reload)
//   localStorage   unr.funnel.v1   {firstDay, done, retSent}    the first visit's Reno day, for the next-day return
import {
  FUNNEL_LOCAL_KEY, FUNNEL_SID_KEY, clampLoadMs, isClientMilestone, newFunnelSid, renoDayOf, funnelDayBefore,
  validDay, validFailReason, validSid,
} from '../../shared/funnel.js';

const HEALTH_TIMEOUT_MS = 4000;
const CFG_WAIT_MS = 5000;
const PROBE_REOPEN_MS = 500;
const PROBE_MAX_OPENS = 6;
const CLEAN_CODES = new Set([1000, 1001, 1005]);
// What marks a browser that has played here before (src/onboard/store.js keys): never a new visitor.
const ONBOARD_KEY = 'unr.onboard.v1';
const PRIOR_KEYS = ['unr-sim-look-v1', 'unr.progress.v1'];

function readJson(st, key) {
  try { const raw = st?.getItem(key); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
function writeJson(st, key, v) {
  try { st?.setItem(key, JSON.stringify(v)); return true; } catch { return false; }
}

/** Has this browser played here before (a created character, an old save)? Storage that cannot be read says no. */
export function hasPriorPlay(storage) {
  try {
    if (!storage) return false;
    const ob = readJson(storage, ONBOARD_KEY);
    if (ob && ob.created === true) return true;
    for (const k of PRIOR_KEYS) if (storage.getItem(k)) return true;
  } catch { /* blocked storage */ }
  return false;
}

/** Same host for page and socket (production behind one reverse proxy): only then is GET /health ours to ask. */
export function sameHostProbe(presenceUrl, loc) {
  try {
    if (!presenceUrl || !loc?.host) return false;
    const u = new URL(presenceUrl);
    if (u.host !== loc.host) return false;
    return (u.protocol === 'wss:' && loc.protocol === 'https:') || (u.protocol === 'ws:' && loc.protocol === 'http:');
  } catch { return false; }
}

/**
 * deps: presenceUrl, isMobile, storage (localStorage), tabStorage (sessionStorage), hasSession (a stored session token),
 * fetch, WS, location, now (ms, monotonic), dateNow (epoch ms), crypto, setTimeout, clearTimeout.
 */
export function createFunnelClient(deps = {}) {
  const now = deps.now || (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  const dateNow = deps.dateNow || (() => Date.now());
  const setT = deps.setTimeout || ((fn, ms) => setTimeout(fn, ms));
  const clearT = deps.clearTimeout || ((h) => clearTimeout(h));
  const storage = deps.storage ?? null;
  const tabStorage = deps.tabStorage ?? null;
  const device = deps.isMobile ? 'phone' : 'desktop';
  const bootStartMs = Number.isFinite(deps.bootStartMs) ? deps.bootStartMs : now();
  const presenceUrl = deps.presenceUrl || null;

  // What this page is, read once at boot (reads only; nothing is written before the server says the funnel is on).
  const today = renoDayOf(dateNow());
  const tabRec = readJson(tabStorage, FUNNEL_SID_KEY);
  const localRec = readJson(storage, FUNNEL_LOCAL_KEY);
  let sid = null, cohortDay = today, isNew = false, resuming = false;
  if (tabRec && validSid(tabRec.sid)) {
    sid = tabRec.sid; resuming = true;
    if (validDay(tabRec.cohortDay)) cohortDay = tabRec.cohortDay;
  } else if (!localRec && !deps.hasSession && !hasPriorPlay(storage)) {
    isNew = true;
    sid = newFunnelSid(deps.crypto);
  }
  const firstSession = isNew || resuming;
  const local = {
    firstDay: localRec && validDay(localRec.firstDay) ? localRec.firstDay : null,
    done: !!localRec?.done,
    retSent: !!localRec?.retSent,
  };

  let state = 'unknown';          // 'unknown' | 'on' | 'off'
  let persisted = false;
  let worldReadyMs = null;
  const pending = [];             // client milestones not yet sent, in order
  const seen = new Set();         // every milestone marked on this page (each goes out once)
  const pendingFails = [];
  const sentFails = new Set();
  let liveSend = null;            // the current game socket's funnel sender (after funnel_cfg)
  let handoffFirstDay = null;
  let handedOff = false;
  let cfgTimer = null;
  const sent = [];                // tests: every frame sent ({via, frame})

  // ---- storage (only when on) ----
  function persist() {
    if (persisted || state !== 'on') return;
    persisted = true;
    if (firstSession) writeJson(tabStorage, FUNNEL_SID_KEY, { sid, cohortDay });
    if (isNew && !localRec) {
      local.firstDay = today; local.done = false; local.retSent = false;
      writeJson(storage, FUNNEL_LOCAL_KEY, { firstDay: local.firstDay, done: false, retSent: false });
    } else if (localRec && !resuming && !local.done) {
      local.done = true;
      writeJson(storage, FUNNEL_LOCAL_KEY, { firstDay: local.firstDay, done: true, retSent: local.retSent });
    }
  }
  function turnOn() {
    if (state === 'off') return;
    state = 'on';
    persist();
  }
  function turnOff() {
    if (state === 'on') return;
    state = 'off';
    pending.length = 0; pendingFails.length = 0;
    closeProbe();
  }

  // ---- the pre-load probe socket (same host only) ----
  let probe = null, probeOpens = 0, probeOpened = false, probeDropped = false, probeTimer = null, probeClosedByUs = false;
  function probeSend(frame) {
    if (!probe || probe.readyState !== 1) return false;
    try { probe.send(JSON.stringify(frame)); sent.push({ via: 'probe', frame }); return true; } catch { return false; }
  }
  function openProbe() {
    if (!firstSession || state !== 'on' || handedOff || probe || !deps.WS || !presenceUrl) return;
    if (probeOpens >= PROBE_MAX_OPENS) return;
    probeOpens++;
    let ws;
    try { ws = new deps.WS(presenceUrl); } catch { return; }
    probe = ws;
    probeClosedByUs = false;
    ws.onopen = () => {
      if (probe !== ws) return;
      const frame = { t: 'funnel_open', sid, device, isNew: isNew && !probeOpened };
      if (!frame.isNew) frame.resuming = true;
      probeSend(frame);
      probeOpened = true;
      if (probeDropped && worldReadyMs === null) sendFail('ws_disconnect_before_ready');
      flushFails();
    };
    ws.onmessage = () => {};
    ws.onerror = () => {};
    ws.onclose = (ev) => {
      if (probe !== ws) return;
      probe = null;
      if (probeClosedByUs || handedOff) return;
      const code = ev && Number.isInteger(ev.code) ? ev.code : 1006;
      if (!CLEAN_CODES.has(code) && worldReadyMs === null) probeDropped = true;
      // still loading: a new probe carries the same session on (the server adopts it by sid)
      if (worldReadyMs === null && state === 'on' && !failedHard) probeTimer = setT(() => { probeTimer = null; openProbe(); }, PROBE_REOPEN_MS);
    };
  }
  function closeProbe() {
    if (probeTimer) { clearT(probeTimer); probeTimer = null; }
    const ws = probe;
    probe = null;
    if (ws) { probeClosedByUs = true; try { ws.close(1000); } catch { /* ignore */ } }
  }

  // ---- failures ----
  let failedHard = false;
  function sendFail(reason) {
    if (sentFails.has(reason)) return true;
    let ok = false;
    if (liveSend) ok = liveSend({ t: 'funnel_fail', reason });
    else if (probe && probe.readyState === 1) ok = probeSend({ t: 'funnel_fail', sid, device, reason });
    if (ok) sentFails.add(reason);
    return ok;
  }
  function flushFails() {
    while (pendingFails.length) {
      if (!sendFail(pendingFails[0])) return;
      pendingFails.shift();
    }
    // a page that cannot show the campus has said so: its probe has nothing more to carry
    if (failedHard && probe && !liveSend) setT(() => closeProbe(), 0);
  }

  // ---- milestones ----
  function sendEv(m) {
    if (!liveSend) return false;
    const frame = { t: 'funnel_ev', m };
    if (m === 'world_ready' && worldReadyMs !== null) frame.loadMs = worldReadyMs;
    return liveSend(frame);
  }
  function flushPending() {
    while (pending.length && liveSend) {
      if (!sendEv(pending[0])) return;
      pending.shift();
    }
  }

  const api = {
    get state() { return state; },
    get device() { return device; },
    get sid() { return sid; },
    get isNew() { return isNew; },
    get resuming() { return resuming; },
    get firstSession() { return firstSession; },
    get loadMs() { return worldReadyMs; },
    get sent() { return sent; },

    /** Same-host only: ask GET /health whether the funnel is on; a load probe opens if it is. Never throws. */
    async probeHealth() {
      if (state !== 'unknown' || !sameHostProbe(presenceUrl, deps.location) || typeof deps.fetch !== 'function') return false;
      let ctrl = null, timer = null;
      try {
        ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        if (ctrl) timer = setT(() => { try { ctrl.abort(); } catch { /* ignore */ } }, HEALTH_TIMEOUT_MS);
        const res = await deps.fetch('/health', { cache: 'no-store', ...(ctrl ? { signal: ctrl.signal } : {}) });
        if (!res || !res.ok) return false;
        const h = await res.json();
        if (h?.funnel !== true || state === 'off') return false;
        turnOn();
        if (firstSession && !handedOff && worldReadyMs === null) openProbe();
        else flushFails();
        return true;
      } catch {
        return false;
      } finally {
        if (timer) clearT(timer);
      }
    },

    /** A client milestone (FUNNEL_CLIENT_ALLOWED). Sent once per page, buffered until the server says the funnel is on. */
    mark(m) {
      if (state === 'off' || !isClientMilestone(m) || seen.has(m)) return;
      if (m === 'world_ready') worldReadyMs = clampLoadMs(now() - bootStartMs);
      seen.add(m);
      if (!firstSession) return; // a returning visitor's milestones are not part of a first session
      if (liveSend && handedOff) { if (!sendEv(m)) pending.push(m); } else pending.push(m);
    },

    /** The campus finished loading (records the load time). */
    worldReady() { api.mark('world_ready'); },

    /** A load failure: webgl_unsupported | asset_error | ws_disconnect_before_ready. */
    fail(reason) {
      if (state === 'off' || !validFailReason(reason) || sentFails.has(reason) || pendingFails.includes(reason)) return;
      if (!firstSession || worldReadyMs !== null) return; // every failure is a load failure: none after the campus is up
      if (reason !== 'ws_disconnect_before_ready') failedHard = true;
      pendingFails.push(reason);
      if (state === 'on') flushFails();
    },

    /** Wire the game socket (engine.net or the link): funnel_cfg turns the funnel on and the handoff goes out. */
    attachNet(net) {
      if (!net || typeof net.on !== 'function') return () => {};
      const offs = [];
      offs.push(net.on('welcome', () => {
        liveSend = null;
        if (state !== 'unknown') return;
        if (cfgTimer) clearT(cfgTimer);
        cfgTimer = setT(() => { cfgTimer = null; if (state === 'unknown') turnOff(); }, CFG_WAIT_MS);
      }));
      offs.push(net.on('funnel_cfg', (ev) => {
        if (!ev || ev.on !== true || typeof ev.send !== 'function' || state === 'off') return;
        if (cfgTimer) { clearT(cfgTimer); cfgTimer = null; }
        turnOn();
        const send = (frame) => { const ok = ev.send(frame); if (ok) sent.push({ via: 'live', frame }); return ok; };
        liveSend = send;
        const frame = { t: 'funnel_handoff', sid: sid || newFunnelSid(deps.crypto), device, isNew: isNew && !handedOff && !probeOpened };
        if (!frame.isNew && firstSession) frame.resuming = true;
        if (firstSession && worldReadyMs !== null) frame.loadMs = worldReadyMs;
        handoffFirstDay = null;
        // only a visit on a later Reno day is a return: a same-day second tab must not spend retSent before the next day
        if (!firstSession && local.firstDay && !local.retSent && local.firstDay < renoDayOf(dateNow())) {
          frame.firstDay = local.firstDay;
          handoffFirstDay = local.firstDay;
        }
        if (!sid) sid = frame.sid; // a returning visitor: a throwaway id for this page only (never stored)
        if (!send(frame)) { liveSend = null; return; }
        handedOff = true;
        closeProbe();
        if (frame.loadMs !== undefined) {
          const i = pending.indexOf('world_ready');
          if (i >= 0) pending.splice(i, 1); // the handoff carried it
        }
        flushPending();
        flushFails();
      }));
      offs.push(net.on('funnel_ack', () => {
        if (handoffFirstDay && !local.retSent) {
          local.retSent = true;
          writeJson(storage, FUNNEL_LOCAL_KEY, { firstDay: local.firstDay, done: true, retSent: true });
        }
        handoffFirstDay = null;
      }));
      offs.push(net.on('socket', (ev) => { if (ev && ev.open === false) liveSend = null; }));
      return () => { for (const off of offs) { try { off?.(); } catch { /* ignore */ } } };
    },

    /** Tests and teardown. */
    dispose() {
      if (cfgTimer) { clearT(cfgTimer); cfgTimer = null; }
      closeProbe();
      liveSend = null;
    },
  };
  return api;
}

// ---- the page's one funnel (src/main.js creates it; the onboarding, tutorial, quests and sign-in modal mark it) ----
let current = null;

/** Create the page's funnel at boot (idempotent). Returns it. */
export function initFunnel(deps) {
  if (current) return current;
  try { current = createFunnelClient(deps); } catch { current = null; }
  return current;
}

/** The page's funnel, or null (a build path that never started it: every call below is then a no-op). */
export function getFunnel() { return current; }

export function funnelMark(m) { try { current?.mark(m); } catch { /* never breaks the game */ } }
export function funnelFail(reason) { try { current?.fail(reason); } catch { /* never breaks the game */ } }
export function funnelWorldReady() { try { current?.worldReady(); } catch { /* never breaks the game */ } }
export function funnelAttachNet(net) { try { return current?.attachNet(net) || (() => {}); } catch { return () => {}; } }

/** Tests: forget the page's funnel. */
export function _resetFunnel() { try { current?.dispose(); } catch { /* ignore */ } current = null; }

export { funnelDayBefore };
