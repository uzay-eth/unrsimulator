// Same-browser single-session guard (newest-wins) for both visitors and signed-in accounts.
// Uses BroadcastChannel with a localStorage 'storage'-event fallback so opening a second tab in the same browser
// immediately retires the older tab without ping-ponging. Different browsers/devices stay independent here (accounts
// across devices are enforced server-side via `{t:'session_replaced'}`).

export const SESSION_REPLACED_TEXT = 'UNR Simulator is open in another tab or device. Only one can play at a time.';
export const SINGLE_TAB_CHANNEL = 'unr-sim.single-session';
export const SINGLE_TAB_STORAGE_KEY = 'unr-sim.active-tab';

/** Random per-page-load tab identifier (128-bit hex when crypto is available). Never stored in sessionStorage so
 * browser "Duplicate Tab" never copies an existing tab's id. */
export function makeTabId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const b = new Uint8Array(16);
      crypto.getRandomValues(b);
      let s = '';
      for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0');
      return s;
    }
  } catch { /* fall through */ }
  return (Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)).slice(0, 32);
}

/**
 * Claim active-tab ownership for this page load (newest-wins, zero ping-pong):
 * - Broadcasts one `{t:'claim', tabId, ts}` at startup via BroadcastChannel and localStorage.
 * - Any older tab receiving a newer claim immediately disposes its listeners (never replies) and calls `onReplaced`.
 */
export function createSingleTabGuard({
  tabId = makeTabId(),
  onReplaced = null,
  channelName = SINGLE_TAB_CHANNEL,
  storageKey = SINGLE_TAB_STORAGE_KEY,
  BroadcastChannelImpl = typeof BroadcastChannel !== 'undefined' ? BroadcastChannel : null,
  storage = undefined,
  win = typeof window !== 'undefined' ? window : null,
  now = () => Date.now(),
} = {}) {
  const myTs = Number(now()) || Date.now();
  let replaced = false;
  let disposed = false;
  let bc = null;

  const getStorage = () => {
    try { return storage !== undefined ? storage : (typeof localStorage !== 'undefined' ? localStorage : null); }
    catch { return null; }
  };

  function isNewerClaim(msg) {
    if (!msg || typeof msg !== 'object' || msg.t !== 'claim') return false;
    if (typeof msg.tabId !== 'string' || !msg.tabId || msg.tabId === tabId) return false;
    const ts = Number(msg.ts);
    if (!Number.isFinite(ts)) return false;
    return ts > myTs || (ts === myTs && msg.tabId > tabId);
  }

  function handleClaim(msg, source) {
    if (replaced || disposed) return;
    if (!isNewerClaim(msg)) return;
    replaced = true;
    dispose();
    try { onReplaced?.({ source, tabId: msg.tabId, ts: msg.ts }); } catch { /* ignore */ }
  }

  function onStorage(ev) {
    if (!ev || ev.key !== storageKey || typeof ev.newValue !== 'string') return;
    try { handleClaim(JSON.parse(ev.newValue), 'storage'); } catch { /* ignore */ }
  }

  if (BroadcastChannelImpl) {
    try {
      bc = new BroadcastChannelImpl(channelName);
      bc.onmessage = (ev) => { handleClaim(ev?.data, 'broadcast'); };
    } catch { bc = null; }
  }

  if (win && typeof win.addEventListener === 'function') {
    try { win.addEventListener('storage', onStorage); } catch { /* ignore */ }
  }

  const claim = { t: 'claim', tabId, ts: myTs };
  if (bc) {
    try { bc.postMessage(claim); } catch { /* ignore */ }
  }
  const st = getStorage();
  if (st && typeof st.setItem === 'function') {
    try { st.setItem(storageKey, JSON.stringify(claim)); } catch { /* private mode / quota */ }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (bc) {
      try { bc.onmessage = null; bc.close?.(); } catch { /* ignore */ }
      bc = null;
    }
    if (win && typeof win.removeEventListener === 'function') {
      try { win.removeEventListener('storage', onStorage); } catch { /* ignore */ }
    }
  }

  return {
    tabId,
    ts: myTs,
    get replaced() { return replaced; },
    dispose,
  };
}
