// Connection lifecycle and protocol for the shared campus (docs/PROTOCOL.md). No THREE, no DOM: runs in the
// browser and in Node (global WebSocket) so it can be tested against a fake server.
import {
  PROTOCOL_VERSION, STATE_HZ, BUBBLE_MS, EMOTES, PHRASES, CHAT_MAX_LEN, MODE_NAMES,
  FLAG_GROUNDED, FLAG_EMOTING, LEVEL_UP_MIN_MS, validLook, validLevel, validWhisperTarget, decodeSnapshot,
} from '../../shared/protocol.js';
import { SOCIAL_MENU } from '../config.js';
import { Clock, pushSample } from './interp.js';
import { makeTabId } from './single-tab.js';

const BACKOFF_MIN = 1000, BACKOFF_MAX = 30000;
// codes after which we wait much longer before knocking again (ms)
const HOLD_OFF = { full: 20000, banned: 300000, origin: 300000, version: 300000 };
const SEND_MIN_MS = 1000 / STATE_HZ - 6;       // frame jitter allowance
const IDLE_KEEPALIVE_MS = 1000;                // an unchanged state is still resent this often
const LEGACY_SESSION_KEY = 'unr-sim.session'; // unscoped (before the per-origin fix): never sent, deleted on sight
const SESSION_PREFIX = 'unr-sim.session@';    // + server origin, e.g. unr-sim.session@wss://campus.example
const BAG_PREFIX = 'unr-sim.bag@';            // the guest bag token (docs/HUNT.md), scoped per server origin like the session
const TEXT_MAX = 131072;                       // inbound text frame cap (history replies can be large)
const CORRECTION_MIN_M = 5;                    // PROTOCOL.md: snap back only when the accepted position is > 5 m away
const LEVEL_GAP_MS = LEVEL_UP_MIN_MS + 250;    // the server accepts one lv (old + 1) per LEVEL_UP_MIN_MS
// replaced (4001: the same session opened in another tab; retrying would knock that tab off in turn), kicked / refused
// (4002, bans) and protocol version mismatch (4003): do not retry
// while a sign-out made here waits for the server's answer: the chat frames that were still sent to the account
const OUT_DROP = new Set(['chat', 'pm', 'history', 'blocked', 'sys', 'pref', 'name']);
const OUT_WAIT_MS = 4000;
const STOP_CLOSE = new Map([[4001, 'replaced'], [4002, 'kicked'], [4003, 'version']]);
const STOP_ERR = new Set(['banned', 'version', 'session_replaced']);
const EMOTE_LABEL = { wave: 'waves', cheer: 'cheers!', sit: 'sits down', dance: 'dances', point: 'points', shrug: 'shrugs', clap: 'claps', laugh: 'laughs' };

export function originOf(url) {
  try { const o = new URL(url).origin; return o && o !== 'null' ? o : null; } catch { return null; }
}

// The session token is scoped to the server origin that issued it (review finding #2): the key includes the origin and
// the stored value repeats it, so a token is never sent in hello.auth to any other server.
// A token the storage has no room for (full) is kept in this tab's sessionStorage instead (its own room), so a sign-in
// still holds when the page starts again in this tab (src/onboard/owner.js restarts the page on a sign-in).
function makeStore(origin, storage, prefix = SESSION_PREFIX, tabStorage = undefined) {
  const st = () => { try { return storage !== undefined ? storage : (typeof localStorage !== 'undefined' ? localStorage : null); } catch { return null; } };
  const tab = () => { try { return tabStorage !== undefined ? tabStorage : (typeof sessionStorage !== 'undefined' ? sessionStorage : null); } catch { return null; } };
  const key = origin ? prefix + origin : null;
  try { st()?.removeItem(LEGACY_SESSION_KEY); } catch { /* ignore */ }
  const entry = (s) => {
    try {
      const raw = s?.getItem(key);
      const v = raw ? JSON.parse(raw) : null;
      return v && v.o === origin && typeof v.t === 'string' && v.t.length <= 128 ? v : null;
    } catch { return null; }
  };
  const read = (s) => entry(s)?.t ?? null;
  return {
    get() { return key ? (read(st()) ?? read(tab())) : null; },
    // the session's end on this browser's clock (the server's word, set with ends()), or null when not known
    endsAt() {
      if (!key) return null;
      const v = entry(st()) ?? entry(tab());
      return v && Number.isFinite(v.e) ? v.e : null;
    },
    ends(token, at) {
      if (!key || typeof token !== 'string' || !Number.isFinite(at)) return;
      for (const s of [st(), tab()]) {
        const v = entry(s);
        if (!v || v.t !== token) continue;
        try { s.setItem(key, JSON.stringify({ o: origin, t: token, e: Math.round(at) })); } catch { /* no room: the end stays unknown */ }
      }
    },
    set(token) {
      if (!key) return;
      const v = JSON.stringify({ o: origin, t: token });
      let kept = false;
      try { st()?.setItem(key, v); kept = read(st()) === token; } catch { kept = false; }
      if (kept) { try { tab()?.removeItem(key); } catch { /* ignore */ } return; }
      try { st()?.removeItem(key); } catch { /* ignore */ }
      try { tab()?.setItem(key, v); } catch { /* ignore */ }
    },
    del() { if (key) { try { st()?.removeItem(key); } catch { /* ignore */ } try { tab()?.removeItem(key); } catch { /* ignore */ } } },
  };
}

/** Tests: the session store of the server at url (get, set, del), over storage and the tab's sessionStorage. */
export function _sessionStore(url, storage, tabStorage) { return makeStore(originOf(url), storage, SESSION_PREFIX, tabStorage); }

// Does this browser hold a session token for the server at url (the one createLink would send in hello.auth)?
// A session the server said ends before now (its end kept with the token, on this browser's clock) does not count: the
// server would refuse it, so the page does not show its account's progress before that answer (src/onboard/owner.js).
export function hasStoredSession(url, storage, tabStorage = undefined, now = Date.now()) {
  const origin = url ? originOf(url) : null;
  if (!origin) return false;
  const st = makeStore(origin, storage, SESSION_PREFIX, tabStorage);
  if (!st.get()) return false;
  const end = st.endsAt();
  return !(end !== null && end <= now);
}

export function newRemote(id) {
  return {
    id, name: '', look: null, level: 1, x: 0, y: 0, z: 0, heading: 0, mode: 'walk', speed: 0, lastSeen: 0,
    // internals (renderer):
    buf: [], turnRate: 0, grounded: true, running: false, emoting: false, vy: 0, far: false,
    emote: null, emoteT: 0, emoteGrace: 0, bubble: null, hasPos: false, dispInit: false,
  };
}

export function createLink({ url, getLook, getLevel, getName, getLookEdited, getVisitor, tabId, WS, now = () => performance.now(), rand = Math.random, storage, levelGapMs = LEVEL_GAP_MS } = {}) {
  const WSImpl = WS || (typeof WebSocket !== 'undefined' ? WebSocket : null);
  const clientTabId = typeof tabId === 'string' && tabId.length > 0 && tabId.length <= 64 ? tabId : makeTabId();
  const handlers = new Map();
  const link = {
    state: url && WSImpl ? 'connecting' : 'off', // 'off' only without a url; nothing happens until connect()
    tabId: clientTabId,
    selfId: null, name: null, count: 1, features: { chat: false, pm: false, stream: false, auth: false }, weather: null,
    players: new Map(), clock: new Clock(), onCorrection: null,
    self: { x: 0, y: 0, z: 0, heading: 0, bubble: null },
    // the last position this connection sent the server, and how many times a sent position was more than 25 m from the
    // one before (the server takes such a move for a jump: server/year TELEPORT_JUMP_M). The quest line measures the walk
    // after a landing on these, as the server does (src/mmo createWalkMeter), not on positions a congested socket skipped.
    sent: null, sentJumps: 0,
    level: 1, serverLevel: 1, banners: null, student: null, lastErr: null, stopped: null, attempts: 0, stats: { snapshots: 0, bytes: 0, joins: 0 },
  };
  const origin = url ? originOf(url) : null;
  const session = makeStore(origin, storage);
  const bagStore = makeStore(origin, storage, BAG_PREFIX);
  link.hunt = { on: false, season: null, bag: null, finds: new Map(), story: false };
  let ws = null, retryTimer = null, keepTimer = null, wantOpen = false, resume = null, authToken = session.get();
  let lvTimer = null, lastLvSent = -1e15;
  let lastSend = -1e9, lastPack = null, lastSentKey = "", seq = 0, forceNext = false, lastLookSend = -1e9, lookTimer = null, pendingLook = null;
  let sawWelcome = false, lastEm = -1e9, lastPh = -1e9;
  let desiredName = null, profilePid = null, clearedGuestName = null;

  function on(ev, cb) {
    if (!handlers.has(ev)) handlers.set(ev, new Set());
    handlers.get(ev).add(cb);
    return () => handlers.get(ev)?.delete(cb);
  }
  function emit(ev, payload, extra) {
    const set = handlers.get(ev);
    if (!set) return;
    for (const cb of [...set]) { try { cb(payload, extra); } catch (e) { console.error('[net] handler', ev, e); } }
  }
  function setState(s) { if (link.state !== s) { link.state = s; emit('state', s); } }
  // student gate (wave 3B): signed out here is a guest, and a guest is a visitor, before the server's own frame comes.
  // Registered first, so every other 'auth' listener already sees it.
  on('auth', (m) => { if (m?.state === 'signed_out' && link.student?.student) { link.student = { gate: link.student.gate, student: false }; emit('student', link.student); } });

  function send(obj) {
    if (!ws || ws.readyState !== 1) return false;
    try { ws.send(JSON.stringify(obj)); return true; } catch { return false; }
  }

  // A sign-out sent from this page and not yet answered. Frames arrive in order, so everything the server sends before
  // its own signed_out was sent to the account, not to the guest this page already shows: those frames are dropped
  // (review of #171, Opus). No answer in time, or the sign-out refused: reconnect, which the server takes as a guest.
  let outTimer = null;
  function outDone() { clearTimeout(outTimer); outTimer = null; }
  function outForce() {
    outDone();
    const s = ws; if (!s) return;
    ws = null; try { s.onmessage = null; s.close(1000); } catch { /* ignore */ }
    onClose();
  }

  function currentLook() {
    let l = null;
    try { l = validLook(getLook?.()); } catch { /* fall through */ }
    return l;
  }

  function connect() {
    if (!url || !WSImpl) return;
    if (link.stopped === 'session_replaced') return; // replaced session stays halted until page reload ('Play here')
    wantOpen = true; link.stopped = null;
    if (ws || retryTimer) return;
    open();
  }

  function stopReplaced(closeCode = null) {
    if (link.stopped === 'session_replaced') return;
    wantOpen = false;
    link.stopped = 'session_replaced';
    link.lastErr = 'session_replaced';
    clearTimeout(retryTimer); retryTimer = null;
    clearInterval(keepTimer); keepTimer = null;
    clearTimeout(lookTimer); lookTimer = null; pendingLook = null;
    clearTimeout(lvTimer); lvTimer = null;
    outDone();
    const s = ws;
    ws = null;
    if (s) { try { s.close(1000); } catch { /* ignore */ } }
    profilePid = null; clearedGuestName = null; link.name = null;
    dropPlayers(); clearFinds();
    link.count = 1; link.selfId = null; link.banners = null;
    emit('count', link.count, null);
    setState('off');
    emit('stopped', { code: 'session_replaced', close: closeCode });
  }

  function open() {
    clearTimeout(retryTimer); retryTimer = null;
    setState(link.attempts === 0 ? 'connecting' : 'retrying');
    let sock;
    try { sock = new WSImpl(url); } catch { sock = null; }
    if (!sock) { scheduleRetry(); return; }
    ws = sock;
    ws.binaryType = 'arraybuffer';
    link.lastErr = null; sawWelcome = false;
    ws.onopen = () => {
      const look = currentLook();
      link.level = validLevel(getLevel?.()) || link.level || 1;
      link.serverLevel = link.level; // the server takes the hello level as is (clamped); lv steps go from here
      const m = { t: 'hello', v: PROTOCOL_VERSION, look, level: link.level, tabId: clientTabId };
      if (SOCIAL_MENU) m.showWhisperTargets = true;
      if (resume) m.resume = resume;
      if (authToken) m.auth = authToken;
      const bt = bagStore.get(); if (bt) m.bag = bt;
      const isVis = !authToken && typeof getVisitor === 'function' && getVisitor();
      if (isVis) {
        m.visitor = true;
      } else {
        const reqName = desiredName ?? (typeof getName === 'function' ? getName() : null);
        if (typeof reqName === 'string' && reqName.trim()) m.name = reqName.slice(0, 64);
      }
      if (typeof getLookEdited === 'function' && getLookEdited()) m.lookEdited = true;
      send(m);
    };
    ws.onmessage = (ev) => { if (ws === sock) { try { onMessage(ev.data); } catch (e) { console.error('[net] message', e); } } };
    ws.onerror = () => { /* the close event follows; stay quiet */ };
    ws.onclose = (ev) => { if (ws === sock) onClose(ev && ev.code); };
  }

  function onClose(code) {
    ws = null;
    profilePid = null;
    clearedGuestName = null;
    link.name = null;
    outDone(); // nothing more comes from that socket; the next hello carries no session
    clearInterval(keepTimer); keepTimer = null;
    clearTimeout(lookTimer); lookTimer = null; pendingLook = null;
    clearTimeout(lvTimer); lvTimer = null;
    dropPlayers(); clearFinds();
    link.count = 1; link.selfId = null;
    link.banners = null;
    emit('count', link.count, null);
    // every socket that closes says so, also one that never reached welcome (the state may not change: 'retrying' stays)
    emit('socket', { open: false, code: code ?? null });
    // banned / kicked (4002), version mismatch (4003) or an err that says so: stay off, no automatic reconnect
    if (wantOpen && (STOP_CLOSE.has(code) || STOP_ERR.has(link.lastErr))) {
      wantOpen = false; link.stopped = STOP_ERR.has(link.lastErr) ? link.lastErr : STOP_CLOSE.get(code);
      clearTimeout(retryTimer); retryTimer = null;
      const ev = { code: link.stopped, close: code ?? null };
      if (link.stopped === 'banned' && link.lastErrUntil !== undefined) ev.until = link.lastErrUntil; // ms epoch, or null = no end
      emit('stopped', ev);
    }
    if (!wantOpen) { setState('off'); return; }
    scheduleRetry();
  }

  function scheduleRetry() {
    link.attempts++;
    let d = Math.min(BACKOFF_MAX, BACKOFF_MIN * 2 ** (link.attempts - 1));
    d *= 0.7 + 0.6 * rand();
    const hold = HOLD_OFF[link.lastErr];
    if (hold) d = Math.max(d, hold * (0.9 + 0.2 * rand()));
    link.nextRetryMs = Math.round(d);
    setState('retrying');
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => { retryTimer = null; if (wantOpen) open(); }, d);
  }

  function close() {
    wantOpen = false;
    clearTimeout(retryTimer); retryTimer = null;
    const s = ws;
    if (s) { try { s.close(1000); } catch { /* ignore */ } ws = null; onClose(); }
    else setState('off');
  }

  function clearFinds() {
    if (!link.hunt.finds.size) return;
    const del = [...link.hunt.finds.keys()]; link.hunt.finds.clear(); emit('finds', { add: [], del });
  }

  function dropPlayers() {
    for (const p of link.players.values()) emit('leave', p);
    link.players.clear();
  }

  // ---------------- incoming ----------------
  function onMessage(data) {
    if (typeof data === 'string') { link.stats.bytes += data.length; return onText(data); }
    if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) { link.stats.bytes += data.byteLength; return onSnapshot(data); }
    if (typeof Blob !== 'undefined' && data instanceof Blob) return; // binaryType is arraybuffer; ignore anything else
  }

  function onText(s) {
    if (s.length > TEXT_MAX) return;
    let m;
    try { m = JSON.parse(s); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    const t = now();
    if (outTimer !== null && OUT_DROP.has(m.t)) return; // sent to the account that signed out here (see outTimer)
    switch (m.t) {
      case 'welcome': {
        if (!Number.isInteger(m.id)) return;
        link.selfId = m.id; link.name = typeof m.name === 'string' ? m.name : null;
        if (typeof m.resume === 'string') resume = m.resume;
        link.features = featuresOf(m.features);
        if (link.student !== null) { link.student = null; emit('student', null); } // the server sends {t:'student'} after welcome while its gate is on
        if (typeof m.bagToken === 'string' && m.bagToken.length <= 128) bagStore.set(m.bagToken);
        clearFinds();
        link.hunt.story = false; // a new connection says again whether it takes hand-ins
        if (m.hunt && typeof m.hunt === 'object') { link.hunt.on = !!m.hunt.on; link.hunt.season = m.hunt.season || null; link.hunt.bag = m.hunt.bag || null; link.hunt.story = m.hunt.story === true; emit('hunt', link.hunt); }
        if (validWeather(m.weather)) { link.weather = validWeather(m.weather); emit('weather', link.weather); }
        link.count = Number.isInteger(m.count) && m.count > 0 ? m.count : 1;
        if (Number.isFinite(m.serverTime)) link.clock.init(m.serverTime, t);
        dropPlayers();
        link.attempts = 0; sawWelcome = true; forceNext = true; lastSentKey = ''; link.sent = null;
        if (Number.isInteger(m.level)) link.serverLevel = validLevel(m.level) || link.serverLevel;
        lastLvSent = -1e15; // a new connection on the server has no level-up history
        clearInterval(keepTimer);
        keepTimer = setInterval(keepAlive, 4000);
        setState('online');
        desiredName = null;
        clearedGuestName = null;
        if (m.profile && typeof m.profile === 'object') {
          profilePid = typeof m.profile.pid === 'string' ? m.profile.pid : '__welcome__';
          if (typeof m.profile.name === 'string') link.name = m.profile.name;
          emit('profile', m.profile);
        }
        if (typeof m.nameAdjusted === 'string' || typeof m.nameRejected === 'string') {
          emit('nameStatus', { name: link.name, adjusted: m.nameAdjusted || null, rejected: m.nameRejected || null });
        }
        emit('welcome', m); emit('count', link.count, link.banners); emit('features', link.features);
        paceLevel();
        return;
      }
      case 'join': {
        if (!Number.isInteger(m.id) || m.id === link.selfId) return;
        const p = link.players.get(m.id) || newRemote(m.id);
        if (SOCIAL_MENU && validWhisperTarget(m.whisperTarget)) p.whisperTarget = m.whisperTarget;
        else delete p.whisperTarget;
        p.name = typeof m.name === 'string' ? m.name.slice(0, 40) : p.name;
        const look = validLook(m.look);
        if (look) p.look = look;
        p.level = validLevel(m.level) || p.level || 1;
        p.verified = m.verified === true; // UNR verified (server/chat/verified.js); shown with VITE_VERIFIED=1
        link.players.set(m.id, p);
        link.stats.joins++;
        emit('join', p);
        return;
      }
      case 'leave': {
        const p = link.players.get(m.id);
        if (!p) return;
        link.players.delete(m.id);
        emit('leave', p);
        return;
      }
      case 'em': {
        if (!EMOTES.includes(m.e)) return;
        if (m.id === link.selfId) return; // our own emote is shown locally by the engine
        const p = link.players.get(m.id);
        if (!p) return;
        startEmote(p, m.e, t);
        emit('emote', { id: m.id, e: m.e, player: p });
        return;
      }
      case 'ph': {
        const text = Number.isInteger(m.i) ? PHRASES[m.i] : null;
        if (!text) return;
        const p = m.id === link.selfId ? link.self : link.players.get(m.id);
        if (!p) return;
        p.bubble = { text, kind: 'phrase', until: t + BUBBLE_MS };
        emit('phrase', { id: m.id, i: m.i, text, player: p });
        return;
      }
      case 'lv': {
        const lv = validLevel(m.level);
        if (!lv) return;
        if (m.id === link.selfId) { link.serverLevel = lv; emit('level', { id: m.id, level: lv, self: true }); paceLevel(); return; }
        const p = link.players.get(m.id);
        if (!p) return;
        p.level = lv;
        emit('level', { id: m.id, level: lv, player: p });
        return;
      }
      case 'count':
        if (Number.isInteger(m.n) && m.n >= 0) {
          link.count = Math.max(1, m.n);
          if (m.banners && typeof m.banners === 'object') link.banners = m.banners;
          emit('count', link.count, link.banners);
        }
        return;
      case 'finds': {
        const add = Array.isArray(m.add) ? m.add : [], del = Array.isArray(m.del) ? m.del : [];
        const added = [], removed = [];
        for (const k of del) if (typeof k === 'string' && link.hunt.finds.delete(k)) removed.push(k);
        for (const f of add) {
          if (!f || typeof f.k !== 'string' || f.k.length > 64 || typeof f.kind !== 'string' || ![f.x, f.y, f.z].every(Number.isFinite)) continue;
          const v = { k: f.k, kind: f.kind.slice(0, 32), x: f.x, y: f.y, z: f.z };
          if (typeof f.set === 'string') v.set = f.set.slice(0, 32);
          link.hunt.finds.set(v.k, v); added.push(v);
        }
        if (added.length || removed.length) emit('finds', { add: added, del: removed });
        return;
      }
      case 'got': {
        if (typeof m.k === 'string') link.hunt.finds.delete(m.k);
        if (m.bag && typeof m.bag === 'object' && !Array.isArray(m.bag)) link.hunt.bag = m.bag; // the server sends the whole bag
        emit('got', m);
        return;
      }
      case 'fx': {
        if (Number.isInteger(m.id) && typeof m.e === 'string') emit('fx', { id: m.id, e: m.e.slice(0, 16), kind: typeof m.kind === 'string' ? m.kind.slice(0, 32) : null, x: m.x, y: m.y, z: m.z, player: link.players.get(m.id) || null });
        return;
      }
      // after sign-in (the guest bag merged into the account) or sign-out (a fresh guest bag); finds were already cleared
      case 'hunt': {
        if (typeof m.bagToken === 'string' && m.bagToken.length <= 128) bagStore.set(m.bagToken);
        link.hunt.on = !!m.on; link.hunt.season = m.season || null; link.hunt.bag = m.bag || null; link.hunt.story = m.story === true;
        emit('hunt', link.hunt);
        return;
      }
      case 'bag': { if (m.bag && typeof m.bag === 'object') { link.hunt.bag = m.bag; emit('bag', m.bag); } return; }
      case 'standing': { emit('standing', m); return; }
      case 'season': { link.hunt.season = m.season || null; link.hunt.on = m.on !== false; emit('season', link.hunt.season); return; }
      case 'weather': {
        const w = validWeather(m);
        if (w) { link.weather = w; emit('weather', w); }
        return;
      }
      case 'session_replaced': {
        stopReplaced(4001);
        return;
      }
      case 'features': {
        link.features = featuresOf(m);
        emit('features', link.features);
        return;
      }
      case 'err': {
        const code = typeof m.code === 'string' ? m.code.slice(0, 24) : 'error';
        link.lastErr = code;
        if (code === 'auth' && authToken) { authToken = null; session.del(); } // stale session: come back as a guest
        const e = { code };
        if (typeof m.m === 'string') e.m = m.m.slice(0, 24);
        if (e.m === 'name') desiredName = null;
        if (typeof m.ref === 'string') e.ref = m.ref.slice(0, 24);
        if (m.until === null || Number.isFinite(m.until)) e.until = m.until;
        link.lastErrUntil = e.until;
        if (Number.isFinite(m.retryS)) e.retryS = m.retryS;
        if (outTimer !== null && (e.ref === 'auth_logout' || e.m === 'auth_logout')) { outForce(); return; } // the sign-out was refused (by the chat module: ref; by the server's own gate: m): come back as a guest
        if (code === 'pick') { emit('pickErr', { k: typeof m.k === 'string' ? m.k : null, why: typeof m.why === 'string' ? m.why.slice(0, 24) : 'error' }); return; }
        emit('err', e);
        return;
      }
      case 'you': {
        if (Array.isArray(m.p) && m.p.length >= 3 && m.p.every(Number.isFinite)) {
          forceNext = true; // either way the server gets our current state promptly
          const S = link.self, dx = m.p[0] - S.x, dy = m.p[1] - S.y, dz = m.p[2] - S.z;
          if (dx * dx + dy * dy + dz * dz <= CORRECTION_MIN_M * CORRECTION_MIN_M) return; // small: not worth a snap
          S.x = m.p[0]; S.y = m.p[1]; S.z = m.p[2];
          try { link.onCorrection?.(m.p[0], m.p[1], m.p[2]); } catch (e) { console.error('[net] correction', e); }
          emit('correction', { x: m.p[0], y: m.p[1], z: m.p[2] });
        }
        return;
      }
      // ---- S2 chat messages ----
      case 'chat': {
        const from = m.from || {};
        const text = typeof m.text === 'string' ? m.text : '';
        // remember the account id of a speaker so the target frame can message / block them
        if (Number.isInteger(from.id) && typeof from.pid === 'string') { const q = link.players.get(from.id); if (q) q.pid = from.pid; }
        if (m.ch === 'near' && text) {
          const p = from.id === link.selfId ? link.self : link.players.get(from.id) || findByName(from.name);
          if (p) p.bubble = { text: text.slice(0, 120), kind: 'chat', until: t + BUBBLE_MS + Math.min(3000, text.length * 40) };
        }
        emit('chat', m);
        return;
      }
      case 'pm': emit('pm', m); return;
      case 'auth': {
        if (outTimer !== null) { if (m.state !== 'signed_out') return; outDone(); } // an answer to something sent before the sign-out
        let outMsg = m;
        if (m.state === 'signed_in') {
          clearedGuestName = null;
          if (typeof m.token === 'string') { authToken = m.token; session.set(m.token); } // a resumed session has no new token
          // when the session ends, moved onto this browser's clock (hasStoredSession)
          if (authToken && Number.isFinite(m.sessionEnds) && Number.isFinite(m.serverNow)) session.ends(authToken, m.sessionEnds + (Date.now() - m.serverNow));
          const nextPid = typeof m.account?.pid === 'string' ? m.account.pid : null;
          const matchesProfile = !!(profilePid && (profilePid === '__welcome__' || (nextPid && profilePid === nextPid)));
          if (matchesProfile && profilePid === '__welcome__' && nextPid) profilePid = nextPid;
          if (!matchesProfile) profilePid = null;
          link.account = m.account ? (matchesProfile && link.name ? { ...m.account, name: link.name } : m.account) : null;
          if (!matchesProfile && typeof m.account?.name === 'string') link.name = m.account.name; // the server renamed us to the account's name
          if (matchesProfile && m.account && link.account) outMsg = { ...m, account: link.account };
        } else if (m.state === 'signed_out') {
          const keptGuest = clearedGuestName;
          clearedGuestName = null;
          authToken = null; profilePid = null; desiredName = null; resume = null; link.name = keptGuest;
          session.del(); link.account = null; link.blocked = new Set();
        } // the account's block list is not the guest's
        emit('auth', outMsg);
        return;
      }
      case 'profile': {
        if (outTimer !== null && !m.cleared) return; // ignore in-flight account profile frames while local sign-out waits for server
        if (m.cleared) {
          profilePid = null;
          const nextGuest = typeof m.name === 'string' && m.name ? m.name : null;
          clearedGuestName = (link.account !== null || outTimer !== null) ? nextGuest : null;
          link.name = nextGuest;
        } else {
          clearedGuestName = null;
          profilePid = typeof m.pid === 'string' ? m.pid : (link.account?.pid || '__profile__');
          if (typeof m.name === 'string') {
            link.name = m.name;
            if (link.account) link.account = { ...link.account, name: m.name };
          }
        }
        emit('profile', m);
        return;
      }
      case 'name': {
        desiredName = null;
        clearedGuestName = null;
        if (m.ok === true && typeof m.name === 'string') {
          link.name = m.name;
          if (link.account) {
            profilePid = link.account.pid || '__profile__';
            link.account = { ...link.account, name: m.name };
          }
        }
        emit('name', m);
        return;
      }
      case 'blocked': link.blocked = new Set(Array.isArray(m.ids) ? m.ids : []); emit('blocked', m); return;
      case 'pref': {
        if (link.account) {
          if (m.pmPref === 'everyone' || m.pmPref === 'nobody') link.account.pmPref = m.pmPref;
          if (typeof m.selfMuted === 'boolean') link.account.selfMuted = m.selfMuted;
        }
        emit('pref', m);
        return;
      }
      case 'sys': emit('sys', m); return;
      // student status (wave 3B, server/chat/verified.js): {gate, student}, booleans only; null = not told (gate off)
      case 'student': link.student = { gate: m.gate === true, student: m.gate === true && m.student === true }; emit('student', link.student); return;
      case 'unr_verify': emit('unr_verify', m); return;
      case 'history': emit('history', m); return;
      // the first-session funnel (src/funnel, FUNNEL_STATS=1 on the server): the sender only carries funnel_* frames, and
      // only on the socket that advertised it
      case 'funnel_cfg': {
        const sock = ws;
        emit('funnel_cfg', { on: m.on === true, send: (o) => (ws === sock && !!o && typeof o.t === 'string' && o.t.startsWith('funnel_') ? send(o) : false) });
        return;
      }
      case 'funnel_ack': emit('funnel_ack', m); return;
      default: emit('message', m);
    }
  }

  function findByName(name) {
    if (typeof name !== 'string') return null;
    for (const p of link.players.values()) if (p.name === name) return p;
    return null;
  }

  function startEmote(p, e, t) {
    p.emote = e; p.emoteT = 0; p.emoteGrace = 0.7; p.emoting = true;
    p.bubble = { text: EMOTE_LABEL[e] || e, kind: 'emote', until: t + BUBBLE_MS };
  }

  function onSnapshot(buf) {
    if (link.state !== 'online') return;
    const snap = decodeSnapshot(buf);
    if (!snap) return;
    const t = now();
    const st = link.clock.observe(snap.time, t);
    link.stats.snapshots++;
    for (const e of snap.entries) {
      if (e.id === link.selfId) continue;
      let p = link.players.get(e.id);
      if (!p) { p = newRemote(e.id); link.players.set(e.id, p); } // snapshot before join: placeholder until join arrives
      pushSample(p.buf, { t: st, x: e.x, y: e.y, z: e.z, h: e.heading, sp: e.speed, st: e.state });
      p.lastSeen = t;
      if (!p.hasPos) { p.hasPos = true; p.x = e.x; p.y = e.y; p.z = e.z; p.heading = e.heading; p.mode = e.mode; p.speed = e.speed; }
    }
  }

  // ---------------- outgoing ----------------
  function pack(pl) {
    const mode = pl.mode === 'horse' ? 3 : pl.mode === 'bike' ? 2 : pl.mode === 'run' || (pl.mode === 'walk' && (pl.running ?? pl.speed > 5.4)) ? 1 : 0;
    const grounded = pl.grounded !== false;
    const emoting = !!(pl.emoting ?? pl.emote);
    const st = mode | (grounded ? FLAG_GROUNDED : 0) | (emoting ? FLAG_EMOTING : 0);
    const r = (v) => Math.round(v * 100) / 100;
    return [r(pl.x), r(pl.y), r(pl.z), r(wrapTau(pl.heading)), r(Math.min(Math.max(pl.speed || 0, 0), 20)), st];
  }

  function sendState(pl) {
    if (!pl || !Number.isFinite(pl.x) || !Number.isFinite(pl.z)) return;
    link.self.x = pl.x; link.self.y = pl.y; link.self.z = pl.z; link.self.heading = pl.heading;
    if (link.state !== 'online') return;
    const t = now();
    if (!forceNext && t - lastSend < SEND_MIN_MS) return;
    const p = pack(pl);
    const key = p.join(',');
    if (!forceNext && key === lastSentKey && t - lastSend < IDLE_KEEPALIVE_MS) return;
    // congested: skip, state is replaced by the next one anyway; never the landing after a jump (the server waits for it)
    if (!forceNext && ws && ws.bufferedAmount > 65536) return;
    forceNext = false; lastSend = t; lastSentKey = key; lastPack = p;
    if (!send({ t: 's', p, seq: ++seq })) return;
    const prev = link.sent;
    if (prev && Math.hypot(p[0] - prev.x, p[2] - prev.z) > 25) link.sentJumps++;
    link.sent = { x: p[0], z: p[2], grounded: !!(p[5] & FLAG_GROUNDED) };
  }

  function keepAlive() { // tab in the background: no frames, so no sendState; keep the server's idle timer quiet
    if (link.state !== 'online' || !lastPack) return;
    const t = now();
    if (t - lastSend < 8000) return;
    lastSend = t;
    send({ t: 's', p: lastPack, seq: ++seq });
  }

  function teleport(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    if (link.state === 'online') { send({ t: 'tp', to: [Math.round(x * 100) / 100, Math.round(z * 100) / 100] }); forceNext = true; }
  }
  function emote(name) {
    if (!EMOTES.includes(name)) return false;
    const t = now();
    link.self.bubble = { text: EMOTE_LABEL[name] || name, kind: 'emote', until: t + BUBBLE_MS };
    if (link.state !== 'online' || t - lastEm < 250) return false;
    lastEm = t; return send({ t: 'em', e: name });
  }
  function phrase(i) {
    if (!Number.isInteger(i) || !PHRASES[i]) return false;
    const t = now();
    link.self.bubble = { text: PHRASES[i], kind: 'phrase', until: t + BUBBLE_MS };
    if (link.state !== 'online' || t - lastPh < 250) return false;
    lastPh = t; return send({ t: 'ph', i });
  }
  function setLook() { // the server allows one look change per 2 s: send the latest after the gap
    if (link.state !== 'online') return;
    const flush = () => {
      lookTimer = null;
      const look = currentLook();
      if (!look) return;
      lastLookSend = now(); send({ t: 'look', look });
    };
    const wait = 2100 - (now() - lastLookSend);
    if (wait <= 0 && !lookTimer) flush();
    else if (!lookTimer) lookTimer = setTimeout(flush, Math.max(0, wait));
  }

  function setName(name) {
    if (typeof name !== 'string') return false;
    const clean = name.slice(0, 64);
    desiredName = clean.trim() ? clean : null;
    if (link.state !== 'online') return false;
    return send({ t: 'name', name: clean });
  }

  function setLevel(level) { // the engine calls this when the player levels up (and may call it at start-up)
    const lv = validLevel(level);
    if (!lv || lv === link.level) return;
    link.level = lv;
    paceLevel();
  }
  // The server accepts only lv = old + 1, at most one per LEVEL_UP_MIN_MS: walk serverLevel up one step at a time,
  // never faster than levelGapMs, until it reaches the local level. Never sends a jump.
  function paceLevel() {
    clearTimeout(lvTimer); lvTimer = null;
    if (link.state !== 'online' || link.serverLevel >= link.level) return;
    const wait = levelGapMs - (now() - lastLvSent);
    if (wait > 0) { lvTimer = setTimeout(paceLevel, wait); return; }
    const next = link.serverLevel + 1;
    if (!send({ t: 'lv', level: next })) return;
    link.serverLevel = next; lastLvSent = now();
    if (link.serverLevel < link.level) lvTimer = setTimeout(paceLevel, levelGapMs);
  }

  // ---------------- chat and auth wrappers (S2) ----------------
  const text = (s) => String(s ?? '').slice(0, CHAT_MAX_LEN * 2);
  const anyChat = () => link.features.chat || link.features.pm || link.features.stream;
  const chat = {
    get enabled() { return link.features.chat; },
    get streamEnabled() { return link.features.stream; },
    get pmEnabled() { return link.features.pm; },
    get blocked() { return link.blocked || new Set(); },
    send(channel, msg) {
      if (!link.features.chat || (channel !== 'campus' && channel !== 'near')) return false;
      return send({ t: 'chat', ch: channel, text: text(msg) });
    },
    // A live whisper address, an established correspondent pid, or the legacy playerId form.
    // ref (optional): a request id the server echoes to this socket only (a thread opened by live player id)
    pm(to, msg, ref) {
      if (!link.features.pm) return false;
      const m = SOCIAL_MENU && validWhisperTarget(to) ? { whisperTarget: to } : targetOf(to, 'to');
      return m ? send({ t: 'pm', ...m, text: text(msg), ...(typeof ref === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(ref) ? { ref } : {}) }) : false;
    },
    block(id) { const m = targetOf(id, 'id'); return m && anyChat() ? send({ t: 'block', ...m }) : false; },
    unblock(id) { const m = targetOf(id, 'id'); return m && anyChat() ? send({ t: 'unblock', ...m }) : false; },
    report({ playerId, msgId, pid, reason, note } = {}) {
      if (!anyChat()) return false;
      const m = { t: 'report', reason: String(reason ?? '').slice(0, 300) };
      if (Number.isInteger(playerId)) m.playerId = playerId;
      if (Number.isInteger(msgId)) m.msgId = msgId;
      if (typeof pid === 'string' && pid) m.pid = pid.slice(0, 32);
      if (typeof note === 'string' && note.trim()) m.note = note.slice(0, 300);
      if (m.playerId == null && m.msgId == null && m.pid == null) return false;
      return send(m);
    },
    setPmPref(from) { return link.features.pm && (from === 'everyone' || from === 'nobody') ? send({ t: 'pm_pref', from }) : false; },
    setSelfMute(on) { return (link.features.chat || link.features.stream) && link.account ? send({ t: 'mute_self', on: !!on }) : false; },
    history(channel) {
      if (channel === 'campus') return link.features.chat || link.features.stream ? send({ t: 'history', ch: 'campus' }) : false;
      if (channel === 'pm') return link.features.pm ? send({ t: 'history', ch: 'pm' }) : false;
      return false;
    },
  };
  const auth = {
    get account() { return link.account || null; },
    get signedIn() { return !!link.account; },
    get hasToken() { return !!authToken; },
    // sign-in is available when chat, PMs or the hunt's AUTH_ENABLED is on (features.auth; review, Neon F2)
    // consent: {terms, age} accepted in the sign-in dialog (shared/chat-terms.js); the server asks for it while chat or PMs are on
    start(email, consent) { return (link.features.chat || link.features.pm || link.features.auth) ? send({ t: 'auth_start', email: String(email ?? '').slice(0, 254), ...consentOf(consent) }) : false; },
    code(email, code, consent) { return (link.features.chat || link.features.pm || link.features.auth) ? send({ t: 'auth_code', email: String(email ?? '').slice(0, 254), code: String(code ?? '').slice(0, 12), ...consentOf(consent) }) : false; },
    startUnrVerify(email) { return link.account && (link.features.chat || link.features.pm || link.features.auth) ? send({ t: 'unr_verify_start', email: String(email ?? '').slice(0, 254) }) : false; },
    codeUnrVerify(email, code) { return link.account && (link.features.chat || link.features.pm || link.features.auth) ? send({ t: 'unr_verify_code', email: String(email ?? '').slice(0, 254), code: String(code ?? '').slice(0, 12) }) : false; },
    acceptTerms(consent) { return link.account && (link.features.chat || link.features.pm || link.features.auth) ? send({ t: 'terms_accept', ...consentOf(consent) }) : false; },
    deleteAccount() { return link.account && (link.features.chat || link.features.pm || link.features.auth) ? send({ t: 'account_delete', confirm: 'delete' }) : false; },
    // Sign out: the account leaves this page at once, connected or not. The 'auth' event with local: true tells every
    // listener now (the chat forgets what the account was shown before any answer; issue #176). Until the server's own
    // signed_out arrives nothing it sends for chat reaches the page (outTimer); then its 'blocked' brings the guest's
    // block list back. Without an answer in OUT_WAIT_MS the socket is replaced: a new hello without a session is a guest.
    logout() {
      const had = !!(link.account || authToken);
      authToken = null; profilePid = null; clearedGuestName = null; desiredName = null; resume = null; link.name = null;
      session.del(); link.account = null; link.blocked = new Set();
      const sent = send({ t: 'auth_logout' });
      if (sent && had) { clearTimeout(outTimer); outTimer = setTimeout(outForce, OUT_WAIT_MS); outTimer.unref?.(); }
      if (had) emit('auth', { t: 'auth', state: 'signed_out', local: true, sent });
      return sent;
    },
  };
  function consentOf(c) { return c && typeof c.terms === 'string' && c.age === true ? { terms: c.terms.slice(0, 40), age: true } : {}; }
  function targetOf(v, key) {
    if (typeof v === 'string' && v) return { [key]: v.slice(0, 32) };
    if (v && typeof v === 'object') {
      if (typeof v.pid === 'string' && v.pid) return { [key]: v.pid.slice(0, 32) };
      if (Number.isInteger(v.playerId) && v.playerId >= 0) return { playerId: v.playerId };
    }
    return null;
  }

  const huntApi = {
    pick(k) { return typeof k === 'string' && link.hunt.finds.has(k) ? send({ t: 'pick', k }) : false; },
    requestBag() { return send({ t: 'bag' }); },
    // hand finds in to a quest giver (wave 3B story): only to a server that offers it (hunt.story); it answers with `bag`
    give(kind, n) { return link.hunt.story === true && typeof kind === 'string' && kind.length <= 16 && Number.isInteger(n) && n >= 1 && n <= 10 ? send({ t: 'give', kind, n }) : false; },
    requestStanding() { return send({ t: 'standing' }); },
  };
  Object.assign(link.hunt, huntApi);
  const replaceLocally = () => stopReplaced(null);
  Object.assign(link, { on, emit, connect, close, replaceLocally, sendState, teleport, emote, phrase, setLook, setName, setLevel, chat, auth, send, newRemote, startEmote });
  link.account = null;
  return link;
}

function featuresOf(f) {
  f = f || {};
  const out = { chat: f.chat === true, pm: f.pm === true, stream: f.stream === true, auth: f.auth === true };
  if (f.openSignup === true) out.openSignup = true;
  if (f.playFirst === true) out.playFirst = true; // PLAY_FIRST (docs/designs/play-first.md)
  if (f.signupCompact === true) out.signupCompact = true;
  return out;
}
// server-relayed Open-Meteo reading (docs/LAUNCH.md): WMO code, °C, km/h, cloud 0..1
function validWeather(w) {
  if (!w || typeof w !== 'object' || !Number.isInteger(w.code) || w.code < 0 || w.code > 99) return null;
  const num = (v, lo, hi) => (Number.isFinite(v) && v >= lo && v <= hi ? v : null);
  return { code: w.code, tempC: num(w.tempC, -60, 60), windKmh: num(w.windKmh, 0, 300), cloud: num(w.cloud, 0, 1) };
}
function wrapTau(a) { const T = Math.PI * 2; a = Number(a) || 0; a %= T; return a < 0 ? a + T : a; }
export { MODE_NAMES };
