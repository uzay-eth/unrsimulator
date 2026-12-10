// server/campusguide: the Quad greeter switch and the scripted Campus Guide chat replies (docs/designs/campus-guide.md).
// Off unless CAMPUS_GUIDE=1 (server/index.js attaches it). It has no client-to-server frame:
//   - after welcome every connection gets {t:'cg_cfg', on:true, v:1} (connections already open get it at attach), and
//     the client shows Sage only on a connection that got it;
//   - when a signed-in account younger than CAMPUS_GUIDE_NEW_HOURS (default 24) posts a campus or nearby line that the
//     chat module accepted and shared/campus-guide.js matchHelpIntent finds a help question in it, the asker alone gets
//     {t:'cg_reply', topic, ch} about 0.7 s later. The frame carries a topic id, never text; the client renders the
//     wording from the shared table. Nothing is stored; the log line holds only the topic and the channel.
import { CG_LIMITS, cgCfgFrame, cgReplyFrame, matchHelpIntent } from '../../shared/campus-guide.js';

const MAX_PIDS = 5000;
const SWEEP_MS = 60_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

/** CAMPUS_GUIDE_NEW_HOURS: a finite number > 0 and <= 720, else the default (24). */
export function newHoursOf(env) {
  const raw = env?.CAMPUS_GUIDE_NEW_HOURS;
  const n = raw == null || String(raw).trim() === '' ? NaN : Number(String(raw).trim());
  return Number.isFinite(n) && n > 0 && n <= 720 ? n : CG_LIMITS.newHoursDefault;
}

/**
 * attachCampusGuide(hub, env, opts) -> { advertised: true, close(), _internals }.
 * opts: { now, setTimeout, clearTimeout } for tests (defaults: hub.now() and the timers of the process).
 */
export function attachCampusGuide(hub, env = {}, opts = {}) {
  const now = typeof opts.now === 'function' ? opts.now : (typeof hub.now === 'function' ? () => hub.now() : () => Date.now());
  const setT = typeof opts.setTimeout === 'function' ? opts.setTimeout : setTimeout;
  const clearT = typeof opts.clearTimeout === 'function' ? opts.clearTimeout : clearTimeout;
  const newMs = newHoursOf(env) * HOUR_MS;
  let closed = false;

  const log = (ev, data) => { try { hub.log?.(ev, data); } catch { /* a log line never fails anything */ } };
  // a welcomed connection that is still open: the hub keeps it in hub.conns until it leaves (server/core/hub.js)
  const usable = (c) => !!c && !c.closing && !c.closed && c.phase !== 'gone' && hub.conns?.get?.(c.id) === c;
  const send = (conn, obj) => { try { return usable(conn) ? hub.send(conn, obj) : false; } catch { return false; } };

  // ---- account age: pid -> created (ms); from the chat 'auth' event, else the chat store ----
  const createdByPid = new Map();
  function remember(map, k, v) {
    map.delete(k); map.set(k, v);
    while (map.size > MAX_PIDS) map.delete(map.keys().next().value);
  }
  function createdOf(pid) {
    const c = createdByPid.get(pid);
    if (c > 0) return c;
    try {
      const row = hub.chat?._internals?.store?.q?.accByPid?.get(pid);
      const v = Number(row?.created);
      if (v > 0) { remember(createdByPid, pid, v); return v; }
    } catch { /* store gone */ }
    return 0;
  }

  // ---- limits ----
  const perPid = new Map(); // pid -> { lastAt, topics: Map topic -> ts, times: [ts] }
  let global = []; // reply decision times within the last minute
  let lastSweep = now();
  /** pids signed in on a live connection now. */
  function livePids() {
    const out = new Set();
    for (const c of hub.conns?.values?.() || []) { const p = c?.account?.pid; if (typeof p === 'string') out.add(p); }
    return out;
  }
  // Bounded memory, as the chat module prunes its own per-account caches (server/chat/index.js pruneIdle): a cached
  // creation time is kept only while its account is signed in somewhere; a limit entry until its window has passed (so
  // signing out and in again does not reset the limits).
  function sweep(t) {
    if (t - lastSweep < SWEEP_MS) return;
    lastSweep = t;
    for (const [pid, e] of perPid) if (t - e.lastAt >= CG_LIMITS.windowMs) perPid.delete(pid);
    const live = livePids();
    for (const pid of createdByPid.keys()) if (!live.has(pid)) createdByPid.delete(pid);
  }
  /** Decide and count: true when this pid may get a reply on `topic` now (the reply is counted at once). */
  function take(pid, topic, t) {
    sweep(t);
    global = global.filter((x) => t - x < MINUTE_MS);
    if (global.length >= CG_LIMITS.globalPerMin) return false;
    const e = perPid.get(pid);
    if (e) {
      if (t - e.lastAt < CG_LIMITS.minGapMs) return false;
      const lt = e.topics.get(topic);
      if (lt != null && t - lt < CG_LIMITS.topicWindowMs) return false;
      e.times = e.times.filter((x) => t - x < CG_LIMITS.windowMs);
      if (e.times.length >= CG_LIMITS.perWindow) return false;
    }
    const next = e || { lastAt: 0, topics: new Map(), times: [] };
    next.lastAt = t; next.topics.set(topic, t); next.times.push(t);
    remember(perPid, pid, next);
    global.push(t);
    return true;
  }

  // ---- replies ----
  const timers = new Set(); // every pending reply timer
  const timersByConn = new Map(); // conn -> Set of its pending timers
  const pidByConn = new WeakMap(); // conn -> the pid its last 'auth' event named (a 'sign_out' event carries no pid)
  const stats = { replies: 0, refused: 0 };
  function dropTimer(conn, timer) {
    timers.delete(timer);
    const set = timersByConn.get(conn);
    if (set) { set.delete(timer); if (!set.size) timersByConn.delete(conn); }
  }
  function clearConnTimers(conn) {
    const set = timersByConn.get(conn);
    if (!set) return;
    timersByConn.delete(conn);
    for (const tm of set) { timers.delete(tm); try { clearT(tm); } catch { /* ignore */ } }
  }
  function onChat(data) {
    if (typeof data?.text !== 'string') return;
    const conn = data.conn;
    const pid = conn?.account?.pid;
    if (typeof pid !== 'string' || !pid) return;
    const ch = data.ch;
    const t = now();
    const created = createdOf(pid);
    if (!(created > 0) || t - created >= newMs) return;
    const topic = matchHelpIntent(data.text);
    if (!topic) return;
    const frame = cgReplyFrame(topic, ch);
    if (!frame) return;
    if (!take(pid, topic, t)) { stats.refused++; return; }
    const timer = setT(() => {
      dropTimer(conn, timer);
      // still the same welcomed, open connection, still signed in as the same account
      if (closed || hub.conns?.get?.(conn.id) !== conn || conn.closing || conn.closed || conn.account?.pid !== pid) return;
      if (send(conn, frame) !== false) {
        stats.replies++;
        log('cg_reply', { topic, ch });
        try { hub.funnel?.onGuideReply?.(conn); } catch { /* the funnel never breaks a reply */ }
      }
    }, CG_LIMITS.replyDelayMs);
    timer?.unref?.();
    timers.add(timer);
    if (!timersByConn.has(conn)) timersByConn.set(conn, new Set());
    timersByConn.get(conn).add(timer);
  }
  function onChatEvent(ev, data) {
    if (closed) return;
    try {
      if (ev === 'auth') {
        const pid = data?.pid, created = Number(data?.created || 0);
        const conn = data?.conn;
        if (conn && typeof conn === 'object') {
          if (pidByConn.get(conn) !== pid) clearConnTimers(conn); // another account on this connection
          if (typeof pid === 'string' && pid) pidByConn.set(conn, pid);
        }
        if (typeof pid === 'string' && pid && created > 0) remember(createdByPid, pid, created);
      } else if (ev === 'sign_out') {
        // signed out (also how the chat module ends a deleted account's live sessions): forget the cached creation time
        const conn = data?.conn;
        if (conn && typeof conn === 'object') {
          clearConnTimers(conn);
          const pid = pidByConn.get(conn);
          pidByConn.delete(conn);
          if (pid) createdByPid.delete(pid);
        }
      } else if (ev === 'chat') {
        onChat(data);
      }
    } catch (e) { log('campusguide_error', { where: 'chat', err: String(e?.message || e).slice(0, 160) }); }
  }

  // ---- the chat module: bound at attach, and again on a join if it was attached (or replaced) later ----
  let boundChat = null;
  let offChat = null;
  function bindChat() {
    const chat = hub.chat || null;
    if (chat === boundChat) return;
    try { offChat?.(); } catch { /* chat gone */ }
    offChat = null;
    boundChat = chat;
    if (chat && typeof chat.onEvent === 'function') {
      try { offChat = chat.onEvent(onChatEvent); } catch { offChat = null; }
    }
  }

  // hub.onJoin fires for welcomed real players only (the ambient players are not connections)
  function onJoin(conn) {
    if (closed) return;
    bindChat();
    send(conn, cgCfgFrame(true));
  }

  const unJoin = typeof hub.onJoin === 'function' ? hub.onJoin(onJoin) : null;
  const unLeave = typeof hub.onLeave === 'function' ? hub.onLeave((conn) => { if (conn) clearConnTimers(conn); }) : null;

  const api = {
    advertised: true,
    get on() { return !closed; },
    stats,
    _internals: { perPid, createdByPid, timers, timersByConn, take, onChatEvent, sweep, newMs, get global() { return global; } },
    close() {
      if (closed) return;
      closed = true;
      try { unJoin?.(); } catch { /* hub gone */ }
      try { unLeave?.(); } catch { /* hub gone */ }
      try { offChat?.(); } catch { /* chat gone */ }
      offChat = null; boundChat = null;
      for (const tm of timers) { try { clearT(tm); } catch { /* ignore */ } }
      timers.clear();
      timersByConn.clear();
      perPid.clear();
      createdByPid.clear();
      global = [];
      if (hub.campusGuide === api) delete hub.campusGuide;
    },
  };
  hub.campusGuide = api;
  bindChat();
  for (const c of [...(hub.conns?.values?.() || [])]) onJoin(c);
  log('campusguide', { on: true, newHours: newMs / HOUR_MS });
  return api;
}
