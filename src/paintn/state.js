// Paint the N, today's state on the client: shared when the presence server runs server/paintn, otherwise local to
// this device (and the game says so). Protocol: server/paintn/index.js.
//
// Kept on the device (localStorage `unr.paintn.v1`): the Reno day, the 12 local patch numbers and the number of rounds
// of an offline day, whether this browser already painted today (so a reload is not counted as a second painter) and
// whether today's one-line hint was shown. Nothing else; it is overwritten when the day changes.
import { PATCHES, GOAL, COAT, MIN_MS, renoDay, emptyPatches, validPatches, isFresh, freshness, applyGains, wouldAdd } from '../../server/paintn/rules.js';

const KEY = 'unr.paintn.v1';
const LOCAL_SESSIONS = 3; // offline: the same number of buckets a day as online

function readStore() {
  try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); return s && typeof s === 'object' ? s : {}; } catch { return {}; }
}
function writeStore(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode: this session only */ } }

export function httpBase(wsUrl) {
  try { const u = new URL(wsUrl); return `${u.protocol === 'wss:' ? 'https:' : 'http:'}//${u.host}`; } catch { return null; }
}

// net: the engine's presence object (src/net): { state, url, on(event, cb) }
// early: { ticket, last } = the server's 'paintn' frames that arrived before this module was loaded (place.js)
// pageOrigin: the origin the page was loaded from (tests pass their own; null = none)
export function createPaintState(net, { fetchImpl = (...a) => fetch(...a), now = () => Date.now(), early = null, pageOrigin } = {}) {
  const listeners = new Set();
  // Where the three routes are reached. On the public site the page and the presence server share one origin. A preview
  // can serve the page from another origin than the server, under a content security policy that allows only the socket
  // to it: there a request to the server's own origin never leaves the browser. So the page's own origin is tried first
  // (its web server forwards /paintn/* to the presence server), the server's own origin after it (a dev build, which has
  // no such policy), and the one that answers as server/paintn is kept.
  if (pageOrigin === undefined) pageOrigin = typeof location !== 'undefined' && /^https?:\/\//.test(location.origin || '') ? location.origin : null;
  const bases = [...new Set([pageOrigin, httpBase(net?.url)].filter(Boolean))];
  let good = null;
  let ticket = null;
  let shared = null;   // the server's today, once it has told us
  let sid = null, startedAt = 0;
  let store = readStore();
  if (store.day !== renoDay(now())) store = { day: renoDay(now()), patches: emptyPatches(), sessions: 0, painted: false };
  if (!validPatches(store.patches)) store.patches = emptyPatches();

  const s = {
    // 'shared' = the campus's N from the server; 'local' = only on this device
    get mode() { return shared && ticket && net?.state === 'online' ? 'shared' : 'local'; },
    get patches() { return s.mode === 'shared' ? shared.patches : localDay().patches; },
    get painters() { return s.mode === 'shared' ? shared.painters : 0; },
    get fresh() { return s.mode === 'shared' ? !!shared.fresh : isFresh(localDay().patches); },
    get freshPainters() { return s.mode === 'shared' ? shared.freshPainters : null; },
    get percent() { return Math.round(freshness(s.patches) * 100); },
    on(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    // true once per day on this device: the line that tells a player today's N exists
    takeHint() { const d = localDay(); if (d.hinted) return false; d.hinted = true; writeStore(store); return true; },
    start, finish,
  };

  function localDay() {
    const d = renoDay(now());
    if (store.day !== d) { store = { day: d, patches: emptyPatches(), sessions: 0, painted: false }; writeStore(store); }
    return store;
  }
  function emit(why) { for (const cb of [...listeners]) { try { cb(s, why); } catch (e) { console.error('[paintn]', e); } } }
  function take(m) {
    if (!m || !validPatches(m.patches) || typeof m.day !== 'string') return false;
    const wasFresh = shared ? shared.fresh && shared.day === m.day : false;
    shared = {
      day: m.day, patches: m.patches.slice(0, PATCHES), painters: Number.isInteger(m.painters) && m.painters >= 0 ? m.painters : 0,
      fresh: m.fresh === true, freshPainters: Number.isInteger(m.freshPainters) ? m.freshPainters : null,
    };
    emit(shared.fresh && !wasFresh ? 'fresh' : 'state');
    return true;
  }

  function onFrame(m) {
    if (!m || m.t !== 'paintn') return;
    if (typeof m.k === 'string') { ticket = m.k; sid = null; }
    take(m);
  }
  net?.on?.('message', onFrame);
  if (early?.ticket) onFrame(early.ticket);
  if (early?.last && early.last !== early.ticket) onFrame(early.last);
  net?.on?.('state', () => emit('net'));

  async function post(path, body) {
    for (const b of good ? [good, ...bases.filter((x) => x !== good)] : bases) {
      const j = await postTo(b, path, body);
      // server/paintn always answers {ok: true, ...} or {ok: false, why}; anything else (a static 404, the hub's own
      // not_found, no answer at all) is not it
      if (j && typeof j.ok === 'boolean' && (j.ok || typeof j.why === 'string')) { good = b; return j; }
    }
    good = null;
    return null;
  }
  async function postTo(base, path, body) {
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => ctl?.abort(), 6000);
    try {
      // text/plain keeps this a simple request (no preflight); the server reads JSON
      const r = await fetchImpl(base + path, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(body), signal: ctl?.signal, credentials: 'omit' });
      const j = await r.json();
      return j && typeof j === 'object' ? j : null;
    } catch { return null; } finally { clearTimeout(timer); }
  }

  // -> { mode: 'shared'|'local', counts: boolean, why?, patches } : what the round paints on and whether it will count
  async function start() {
    if (s.mode === 'shared' && bases.length) {
      const r = await post('/paintn/start', { k: ticket });
      if (r) take(r);
      if (r?.ok && typeof r.sid === 'string') { sid = r.sid; startedAt = now(); return { mode: 'shared', counts: true, patches: shared.patches.slice() }; }
      sid = null;
      // 'cap': today's buckets are used up; 'far': the server has not seen us at the trailhead; no answer: unreachable
      return { mode: 'shared', counts: false, why: r?.why || 'offline', patches: shared.patches.slice() };
    }
    const d = localDay();
    return { mode: 'local', counts: d.sessions < LOCAL_SESSIONS, why: d.sessions < LOCAL_SESSIONS ? undefined : 'cap', patches: d.patches.slice() };
  }

  // gains: 12 integers 0..COAT -> { counted, added (percent of the letter), why? }
  async function finish(round, gains) {
    const before = freshness(round.patches);
    if (round.mode === 'shared') {
      if (!round.counts || !sid) return { counted: false, added: 0, why: round.why || 'session' };
      const mySid = sid; sid = null;
      const d = localDay();
      // the server ignores a session shorter than MIN_MS (a skipped climb and a few quick strokes): wait it out
      const wait = Math.min(MIN_MS + 400, MIN_MS + 400 - (now() - startedAt)); // never longer, whatever the device clock does
      if (wait > 0 && gains.some((g) => g > 0)) await new Promise((res) => setTimeout(res, wait));
      const r = await post('/paintn/finish', { k: ticket, sid: mySid, g: gains, again: d.painted === true });
      if (r) take(r);
      if (!r?.ok) return { counted: false, added: 0, why: r?.why || 'offline' };
      if (gains.some((g) => g > 0)) { d.painted = true; writeStore(store); }
      // what the server really added (others may have finished a patch meanwhile; an address has a daily share)
      const want = wouldAdd(round.patches, gains);
      const part = want > 0 && Number.isFinite(r.added) ? Math.min(1, Math.max(0, r.added / want)) : 0;
      return { counted: true, capped: r.capped === true, added: Math.max(0, freshness(addTo(round.patches, gains)) - before) * part };
    }
    if (!round.counts) return { counted: false, added: 0, why: 'cap' };
    const d = localDay();
    applyGains(d.patches, gains);
    if (gains.some((g) => g > 0)) d.sessions++;
    writeStore(store);
    emit(isFresh(d.patches) ? 'fresh' : 'state');
    return { counted: true, added: Math.max(0, freshness(d.patches) - before) };
  }
  function addTo(patches, gains) { const p = patches.slice(); applyGains(p, gains); return p; }

  return s;
}

export { GOAL, COAT };
