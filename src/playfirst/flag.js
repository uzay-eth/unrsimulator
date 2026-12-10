// PLAY_FIRST on this page (docs/designs/play-first.md). The server decides (PLAY_FIRST=1) and says so twice:
//   - GET /health { playFirst: true, openSignup?: true }: asked once at page start, same host only, so the Welcome
//     screen knows before the socket's welcome frame (no label flip on the way in);
//   - net.features.playFirst === true: the welcome / features frames, which win once the socket has spoken.
// Nothing here is a build switch, and nothing is stored. Off or unknown: the page behaves as it did before.
import { isVisitor } from '../ui/social/student.js';

const HEALTH_TIMEOUT_MS = 2500;

let health = { known: false, playFirst: false, openSignup: false };
let probing = null;
const listeners = new Set();

/** Same host for page and socket (production behind one reverse proxy): only then is GET /health ours to ask. */
function sameHost(presenceUrl, loc) {
  try {
    if (!presenceUrl || !loc?.host) return false;
    const u = new URL(presenceUrl);
    if (u.host !== loc.host) return false;
    return (u.protocol === 'wss:' && loc.protocol === 'https:') || (u.protocol === 'ws:' && loc.protocol === 'http:');
  } catch { return false; }
}

/**
 * Ask GET /health once whether PLAY_FIRST is on. Never throws; resolves to the health answer kept here.
 * deps: { presenceUrl, location, fetch, setTimeout, clearTimeout }
 */
export function probePlayFirst(deps = {}) {
  if (probing) return probing;
  const done = (next) => {
    health = { known: true, playFirst: next?.playFirst === true, openSignup: next?.openSignup === true };
    for (const fn of [...listeners]) { try { fn(health); } catch { /* a listener's own trouble */ } }
    return health;
  };
  probing = (async () => {
    const fetchFn = deps.fetch || (typeof fetch === 'function' ? fetch : null);
    const loc = deps.location || (typeof location !== 'undefined' ? location : null);
    if (!fetchFn || !sameHost(deps.presenceUrl, loc)) return done(null);
    const setT = deps.setTimeout || setTimeout;
    const clearT = deps.clearTimeout || clearTimeout;
    let ctrl = null, timer = null;
    try {
      ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      if (ctrl) timer = setT(() => { try { ctrl.abort(); } catch { /* ignore */ } }, HEALTH_TIMEOUT_MS);
      const res = await fetchFn('/health', { cache: 'no-store', ...(ctrl ? { signal: ctrl.signal } : {}) });
      if (!res || !res.ok) return done(null);
      return done(await res.json());
    } catch {
      return done(null);
    } finally {
      if (timer !== null) clearT(timer);
    }
  })();
  return probing;
}

/** has the socket's welcome frame arrived? (its features are the server's word; before it, /health is all we have) */
function socketSpoke(net) {
  return !!net && net.selfId != null;
}

/** PLAY_FIRST is on for this page: the socket's features once it has spoken, the /health answer before that. */
export function playFirstOn(net) {
  if (net?.features?.playFirst === true) return true;
  if (socketSpoke(net)) return false;
  return health.playFirst;
}

/**
 * A visitor who plays the first chapter: PLAY_FIRST on, the server's student gate names this page a visitor, and no
 * account is signed in (a signed-in account the gate still holds back is not a play-first visitor: the server pays
 * the first chapter to a guest holder only, so the page keeps today's words for it).
 */
export function visitorPlays(net) {
  return playFirstOn(net) && isVisitor(net) && !net?.auth?.account;
}

/** open sign-up as /health told it (for the Welcome screen's first paint); null while /health has not answered */
export function healthOpenSignup() {
  return health.known ? health.openSignup : null;
}

/** call fn(health) when /health answers (once); -> unsubscribe */
export function onPlayFirstHealth(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** tests only */
export function _setPlayFirstHealthForTests(next) {
  probing = null;
  health = next
    ? { known: true, playFirst: next.playFirst === true, openSignup: next.openSignup === true }
    : { known: false, playFirst: false, openSignup: false };
}
