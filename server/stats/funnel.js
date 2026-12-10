// Anonymous first-session funnel (FUNNEL_STATS=1, needs STATS_ENABLED=1; docs/designs/first-session-funnel.md).
// Created by server/stats/index.js (attachStats), which flushes its deltas into DATA_DIR/stats.sqlite in the same
// transaction as the daily rows (stats_funnel_daily / _exit / _load / _fail: aggregate integer counters keyed by Reno day,
// device class and an enum).
//
// Privacy: nothing that identifies a person is ever written or logged here. The in-memory state of an open first session
// (keyed by the client's random tab id `sid`) is discarded when the session ends; daily anti-spam keys are HMACs under a
// 32-byte salt held in memory only and replaced at every Reno midnight. STATS_EXCLUDE_PIDS / OWNER_PID stay in memory.
//
// Two paths:
//   pre-hello  a short-lived load probe socket on /ws (server/core/hub.js routes funnel_open / funnel_fail sent before
//              hello here; such a socket is never a player: phase 'funnel', never in hub.conns, max 4 frames, 60 s)
//   live       after welcome: {t:'funnel_cfg', on:true} is sent and conn.onMsg is wrapped (as server/quadfun does), so
//              funnel_* frames never reach the hub while this module is attached.
import { createHmac, randomBytes } from 'node:crypto';
import { bool } from '../core/config.js';
import { capKey as capKeyOf } from '../core/ip.js';
import { Bucket } from '../core/ratelimit.js';
import {
  FUNNEL_EXIT_MILESTONES, FUNNEL_MAX_FRAME, FUNNEL_PLAY_STEPS, bucketLoadMs, parseFunnelEv, parseFunnelFailLive,
  parseFunnelFailPre, parseFunnelHandoff, parseFunnelOpen,
} from '../../shared/funnel.js';
import { createRenoClock, dayBefore } from './time.js';

export const EXIT_GRACE_MS = 30_000;
export const MAX_ACTIVE_SESSIONS = 10_000;
export const MAX_SESSIONS_PER_VISITOR_PER_DAY = 8;
export const MAX_FAILS_PER_REASON_PER_DAY = 4;
export const FUNNEL_RATE = Object.freeze({ perS: 4, burst: 12 });
export const FUNNEL_SWEEP_MS = 1000;
export const FIRST_MOVE_M = 1.5;
const MAX_DAILY_KEYS = 100_000;
const ABNORMAL_OK = new Set([1000, 1001, 1005]);
const T_RE = /"t"\s*:\s*"funnel_/;
const EXIT_SET = new Set(FUNNEL_EXIT_MILESTONES);
const PID_OK = /^[A-Za-z0-9_-]{1,64}$/;

/** On only when both STATS_ENABLED=1 and FUNNEL_STATS=1. */
export function isFunnelEnabled(env = process.env) {
  return bool(env?.STATS_ENABLED, false) && bool(env?.FUNNEL_STATS, false);
}

/** The one-line notice for FUNNEL_STATS=1 without STATS_ENABLED=1 (the funnel stays off), else null. */
export function funnelNotice(env = process.env) {
  if (bool(env?.FUNNEL_STATS, false) && !bool(env?.STATS_ENABLED, false)) {
    return 'FUNNEL_STATS=1 needs STATS_ENABLED=1: the first-session funnel stays off';
  }
  return null;
}

/**
 * Accounts kept out of the funnel: STATS_EXCLUDE_PIDS (comma-separated pids) and OWNER_PID (one pid). 'none' in
 * STATS_EXCLUDE_PIDS turns off the owner-perk fallback (and lists nobody). Never logged, never stored.
 */
export function parseExcludePids(env = process.env) {
  const raw = String(env?.STATS_EXCLUDE_PIDS ?? '').trim();
  const none = raw.toLowerCase() === 'none';
  const pids = new Set();
  if (!none) for (const p of raw.split(',')) { const s = p.trim(); if (PID_OK.test(s)) pids.add(s); }
  const owner = String(env?.OWNER_PID ?? '').trim();
  if (!none && PID_OK.test(owner)) pids.add(owner);
  return { pids, perkFallback: !none };
}

/**
 * opts: exitGraceMs, maxSessionsPerVisitorPerDay, maxFailsPerReasonPerDay, maxActiveSessions, sweepMs (0: no timer;
 * tests call sweep(t)), env (exclusions).
 */
export function createFunnel({ hub, now = Date.now, opts = {}, env = process.env, logError = () => {} } = {}) {
  const renoClock = createRenoClock();
  const exitGraceMs = Number.isFinite(opts.exitGraceMs) && opts.exitGraceMs >= 0 ? opts.exitGraceMs : EXIT_GRACE_MS;
  const maxPerVisitor = Number.isInteger(opts.maxSessionsPerVisitorPerDay) && opts.maxSessionsPerVisitorPerDay > 0
    ? opts.maxSessionsPerVisitorPerDay : MAX_SESSIONS_PER_VISITOR_PER_DAY;
  const maxFails = Number.isInteger(opts.maxFailsPerReasonPerDay) && opts.maxFailsPerReasonPerDay > 0
    ? opts.maxFailsPerReasonPerDay : MAX_FAILS_PER_REASON_PER_DAY;
  const maxActive = Number.isInteger(opts.maxActiveSessions) && opts.maxActiveSessions > 0 ? opts.maxActiveSessions : MAX_ACTIVE_SESSIONS;
  const sweepMs = Number.isFinite(opts.sweepMs) ? Math.max(0, opts.sweepMs) : FUNNEL_SWEEP_MS;
  const excl = parseExcludePids(opts.env || env);

  // in-memory counters only (never written, never logged per value)
  const stats = { invalid: 0, rate: 0, crossIp: 0, capped: 0, opened: 0, adopted: 0, exits: 0, retracted: 0, frames: 0 };

  let closed = false;
  let today = renoClock(now()).day;
  let salt = randomBytes(32);
  const sessions = new Map();          // sid -> session
  const connState = new WeakMap();     // conn -> per-socket state
  const authInfo = new WeakMap();      // conn -> {pid, created}
  const guestInfo = new WeakMap();     // conn -> {holderId, created}
  const liveConns = new Set();         // live conns we wrapped (for unwrap on close)
  // daily (reset at Reno midnight with the salt)
  const visSessions = new Map();       // visKey -> first sessions opened today
  const visFails = new Map();          // visKey|reason -> failures counted today
  const retKeys = new Set();           // 'a:'+pid / 'g:'+holder credited returned_next_day today
  const retVis = new Set();            // visKeys that credited any returned_next_day today
  const pureUnclaimed = new Map();     // visKey -> pure-visitor return credits not yet matched to an account/guest
  // pending additive deltas: kind \0 day \0 device \0 key -> n
  const deltas = new Map();

  const dayOf = (ms) => renoClock(ms).day;

  function ensureDay(t) {
    const d = dayOf(t);
    if (d <= today) return today;
    today = d;
    salt = randomBytes(32);
    visSessions.clear(); visFails.clear(); retKeys.clear(); retVis.clear(); pureUnclaimed.clear();
    return today;
  }

  function visKeyOf(conn) {
    const raw = conn?.capKey || capKeyOf(conn?.ip || '');
    const src = raw && raw !== 'unknown' ? `ip:${raw}` : `conn:${conn?.ownerNonce || conn?.id || 'anon'}`;
    return createHmac('sha256', salt).update(src).digest('hex').slice(0, 24);
  }
  const capOf = (conn) => conn?.capKey || capKeyOf(conn?.ip || '');

  function addDelta(kind, day, device, key, n) {
    const k = `${kind}\u0000${day}\u0000${device}\u0000${key}`;
    const v = (deltas.get(k) || 0) + n;
    if (v === 0) deltas.delete(k); else deltas.set(k, v);
  }

  function isAmbient(conn) {
    try { return !!hub?.isAmbient?.(conn); } catch { return false; }
  }
  function isExcludedPid(pid) {
    if (typeof pid !== 'string' || !pid) return false;
    if (excl.pids.has(pid)) return true;
    if (excl.perkFallback) { try { return hub?.snow?.hasPerk?.(pid) === true; } catch { return false; } }
    return false;
  }
  function isExcludedConn(conn) {
    if (!conn || isAmbient(conn)) return true;
    const a = conn.account;
    if (a && (a.role === 'admin' || a.isAdmin === true)) return true;
    const pid = a?.pid || authInfo.get(conn)?.pid || null;
    return isExcludedPid(pid);
  }
  function accountCreated(conn, pid) {
    const info = authInfo.get(conn);
    if (info && info.pid === pid && info.created > 0) return info.created;
    try {
      const row = hub?.chat?._internals?.store?.q?.accByPid?.get(pid);
      if (row && Number(row.created) > 0) return Number(row.created);
    } catch {}
    return 0;
  }

  function stateOf(conn) { return conn ? connState.get(conn) || null : null; }
  function ensureState(conn, kind) {
    let cs = connState.get(conn);
    if (!cs) {
      cs = {
        kind, session: null, bucket: new Bucket(FUNNEL_RATE.perS, FUNNEL_RATE.burst, now()), handoffDone: false,
        handedOff: false, closeHandled: false, excluded: false, retCredit: null, spawn: null,
      };
      connState.set(conn, cs);
    }
    return cs;
  }

  // ---- crediting ----
  function credit(session, m, t) {
    if (!session || session.excluded || session.ended || session.ms.has(m)) return false;
    session.ms.add(m);
    addDelta('daily', session.cohortDay, session.device, m, 1);
    session.credits.push(['daily', session.cohortDay, session.device, m]);
    if (EXIT_SET.has(m)) session.last = m;
    if (m === 'world_ready') session.worldReadyAt = t;
    return true;
  }
  function creditLoad(session, loadMs) {
    if (!session || session.excluded || session.ended || session.loadCounted) return;
    const b = bucketLoadMs(loadMs);
    if (!b) return;
    session.loadCounted = true;
    addDelta('load', session.cohortDay, session.device, b, 1);
    session.credits.push(['load', session.cohortDay, session.device, b]);
  }
  function creditWorldReady(session, loadMs, t) {
    if (credit(session, 'world_ready', t) && loadMs !== null && loadMs !== undefined) creditLoad(session, loadMs);
  }

  function retractSession(session) {
    for (const [kind, day, device, key] of session.credits) addDelta(kind, day, device, key, -1);
    session.credits = [];
    stats.retracted++;
  }
  function retractConnReturn(cs) {
    const r = cs?.retCredit;
    if (!r) return;
    addDelta('daily', r.day, r.device, 'returned_next_day', -1);
    if (r.pure) {
      const u = pureUnclaimed.get(r.vk) || 0;
      if (u > 0) pureUnclaimed.set(r.vk, u - 1);
    }
    cs.retCredit = null;
  }
  /** An excluded account (owner, admin, perk holder) on this socket: everything it credited goes; it stays excluded. */
  function excludeConn(conn) {
    const cs = stateOf(conn);
    if (!cs) return;
    cs.excluded = true;
    retractConnReturn(cs);
    const s = cs.session;
    if (s && !s.excluded) {
      retractSession(s);
      s.excluded = true;
    }
  }
  /** Not a new visitor after all (an account or guest save from an earlier day): its counts go, nothing more is tracked. */
  function markNotNew(session) {
    if (!session || session.excluded) return;
    retractSession(session);
    session.excluded = true;
    session.notNew = true;
  }

  function openSession(conn, { sid, device }, t) {
    ensureDay(t);
    if (sessions.size >= maxActive) { stats.capped++; return null; }
    const visKey = visKeyOf(conn);
    const n = visSessions.get(visKey) || 0;
    if (n >= maxPerVisitor) { stats.capped++; return null; }
    if (visSessions.size < MAX_DAILY_KEYS || visSessions.has(visKey)) visSessions.set(visKey, n + 1);
    const session = {
      sid, device, cohortDay: today, visKey, capKey: capOf(conn), ms: new Set(), credits: [], last: 'page_open',
      excluded: false, notNew: false, ended: false, liveConn: null, preConns: new Set(), exitAt: null,
      playMs: 0, accruedAt: null, failed: new Set(), loadCounted: false, worldReadyAt: null,
    };
    sessions.set(sid, session);
    stats.opened++;
    credit(session, 'page_open', t);
    return session;
  }

  function attachPre(session, conn) {
    const cs = ensureState(conn, 'pre');
    cs.session = session;
    session.preConns.add(conn);
    session.exitAt = null;
  }

  function finalizeExit(session) {
    if (session.ended) return;
    session.ended = true;
    sessions.delete(session.sid);
    if (session.excluded) return;
    addDelta('exit', session.cohortDay, session.device, session.last, 1);
    session.credits.push(['exit', session.cohortDay, session.device, session.last]); // a later retraction takes the exit too
    stats.exits++;
  }

  function recordFail(session, reason) {
    if (!session || session.excluded || session.ended) return;
    if (session.failed.has(reason)) return;
    if (session.ms.has('world_ready')) return; // a load failure only counts before the campus is up
    const fk = `${session.visKey}|${reason}`;
    const n = visFails.get(fk) || 0;
    if (n >= maxFails) { stats.capped++; return; }
    if (visFails.size < MAX_DAILY_KEYS || visFails.has(fk)) visFails.set(fk, n + 1);
    session.failed.add(reason);
    addDelta('fail', session.cohortDay, session.device, reason, 1);
    session.credits.push(['fail', session.cohortDay, session.device, reason]);
    // a page that cannot show the campus is over: its last milestone is where it stopped
    if (reason !== 'ws_disconnect_before_ready') finalizeExit(session);
  }

  function accrue(session, t) {
    if (!session.liveConn || session.accruedAt === null || session.excluded || session.ended) return;
    const d = Math.max(0, t - session.accruedAt);
    session.accruedAt = t;
    if (!d) return;
    session.playMs += d;
    for (const [m, ms] of FUNNEL_PLAY_STEPS) if (session.playMs >= ms) credit(session, m, t);
  }

  function detachLive(session, conn, t) {
    if (session.liveConn !== conn) return;
    accrue(session, t);
    session.liveConn = null;
    session.accruedAt = null;
    if (!session.preConns.size && !session.ended) session.exitAt = t + exitGraceMs;
  }

  function adopt(session, conn, t) {
    const cs = ensureState(conn, 'live');
    if (session.liveConn && session.liveConn !== conn) {
      // a second tab with the same tab id (a duplicated tab copies sessionStorage): the newest socket carries it on
      const old = session.liveConn;
      accrue(session, t);
      const ocs = stateOf(old);
      if (ocs && ocs.session === session) ocs.session = null;
    }
    session.liveConn = conn;
    session.accruedAt = t;
    session.exitAt = null;
    for (const pre of session.preConns) {
      const pcs = stateOf(pre);
      if (pcs) pcs.handedOff = true;
    }
    cs.session = session;
    stats.adopted++;
  }

  /** returned_next_day for a connection that is not a new visitor. personKey: 'a:'+pid, 'g:'+holder, or null (pure). */
  function creditReturn(conn, cs, personKey, device) {
    if (cs.retCredit || cs.excluded) return;
    const day = dayBefore(today, 1);
    const vk = visKeyOf(conn);
    let pure = false;
    if (personKey) {
      if (retKeys.has(personKey)) return;
      if (retKeys.size < MAX_DAILY_KEYS) retKeys.add(personKey);
      const u = pureUnclaimed.get(vk) || 0;
      if (u > 0) {
        // this person already came back today as a pure visitor from the same address: same person, no second count
        pureUnclaimed.set(vk, u - 1);
        return;
      }
    } else {
      if (retVis.has(vk)) return;
      pure = true;
      if (pureUnclaimed.size < MAX_DAILY_KEYS || pureUnclaimed.has(vk)) pureUnclaimed.set(vk, (pureUnclaimed.get(vk) || 0) + 1);
    }
    if (retVis.size < MAX_DAILY_KEYS) retVis.add(vk);
    addDelta('daily', day, device, 'returned_next_day', 1);
    cs.retCredit = { day, device, vk, pure };
  }

  function maybeReturn(conn, cs, h) {
    if (cs.excluded || isExcludedConn(conn)) return;
    const yesterday = dayBefore(today, 1);
    const pid = conn.account?.pid || null;
    if (pid) {
      const created = accountCreated(conn, pid);
      if (created > 0 && dayOf(created) === yesterday) creditReturn(conn, cs, `a:${pid}`, h.device);
      return;
    }
    const g = guestInfo.get(conn);
    if (g && g.created > 0) {
      if (dayOf(g.created) === yesterday) creditReturn(conn, cs, `g:${g.holderId}`, h.device);
      return;
    }
    if (h.firstDay === yesterday) creditReturn(conn, cs, null, h.device);
  }

  /** An account or guest save older than `ref` (today, or an open session's cohort day): not a first session. */
  function connIsOld(conn, ref = today) {
    const pid = conn.account?.pid || null;
    if (pid) {
      const c = accountCreated(conn, pid);
      return c > 0 && dayOf(c) < ref;
    }
    const g = guestInfo.get(conn);
    return !!(g && g.created > 0 && dayOf(g.created) < ref);
  }

  // ---- pre-hello path (server/core/hub.js routes here) ----
  function handlePreHello(conn, msg, t = now()) {
    if (closed) return;
    stats.frames++;
    const cs = ensureState(conn, 'pre');
    if (!cs.bucket.take(t)) { stats.rate++; return; }
    ensureDay(t);
    if (msg?.t === 'funnel_open') {
      const p = parseFunnelOpen(msg);
      if (!p) { stats.invalid++; return; }
      const existing = sessions.get(p.sid);
      if (existing) {
        if (existing.capKey !== capOf(conn)) { stats.crossIp++; return; }
        attachPre(existing, conn);
        return;
      }
      if (!p.isNew || p.resuming) return; // a reload whose session already ended, or not a first visit
      const s = openSession(conn, p, t);
      if (s) attachPre(s, conn);
      return;
    }
    if (msg?.t === 'funnel_fail') {
      const p = parseFunnelFailPre(msg);
      if (!p) { stats.invalid++; return; }
      let s = sessions.get(p.sid) || null;
      if (s && s.capKey !== capOf(conn)) { stats.crossIp++; return; }
      if (!s && p.isNew) s = openSession(conn, p, t);
      if (!s) return;
      if (!s.preConns.has(conn) && cs.session !== s) attachPre(s, conn);
      recordFail(s, p.reason);
      return;
    }
    stats.invalid++;
  }

  // A pre-hello probe socket went away. Abnormal closes (not 1000/1001/1005, or a dead peer) before world_ready and
  // before any handoff count as ws_disconnect_before_ready; a handed-off socket never does.
  function onPreHelloClose(conn) {
    const cs = stateOf(conn);
    if (!cs || cs.closeHandled) return;
    cs.closeHandled = true;
    const s = cs.session;
    if (!s || closed) return;
    s.preConns.delete(conn);
    if (s.ended) return;
    if (!cs.handedOff && !s.liveConn) {
      const reason = String(conn.closeReason || '');
      const m = /^peer_(\d+)$/.exec(reason);
      const abnormal = m ? !ABNORMAL_OK.has(Number(m[1])) : (reason === 'no_pong' || reason === 'slow');
      if (abnormal) recordFail(s, 'ws_disconnect_before_ready');
    }
    if (!s.ended && !s.liveConn && !s.preConns.size) s.exitAt = now() + exitGraceMs;
  }

  // ---- live path ----
  function send(conn, obj) {
    try { return hub?.send?.(conn, obj); } catch { return false; }
  }

  function handleLive(conn, msg, t) {
    const cs = ensureState(conn, 'live');
    if (!cs.bucket.take(t)) { stats.rate++; return; }
    ensureDay(t);
    switch (msg.t) {
      case 'funnel_handoff': {
        if (cs.handoffDone) { stats.invalid++; return; }
        const h = parseFunnelHandoff(msg);
        if (!h) { stats.invalid++; return; }
        cs.handoffDone = true;
        if (isExcludedConn(conn)) cs.excluded = true;
        const existing = sessions.get(h.sid);
        if (existing && existing.capKey !== capOf(conn)) {
          stats.crossIp++;
        } else if (existing && !existing.ended) {
          if (cs.excluded) {
            cs.session = existing;
            excludeConn(conn);
          } else {
            adopt(existing, conn, t);
            if (connIsOld(conn, existing.cohortDay)) markNotNew(existing); // a save from the session's own day is its own
            else if (h.loadMs !== null) creditWorldReady(existing, h.loadMs, t);
          }
        } else if (!existing && !cs.excluded) {
          if (h.isNew && !h.resuming && !connIsOld(conn)) {
            const s = openSession(conn, h, t);
            if (s) {
              adopt(s, conn, t);
              if (h.loadMs !== null) creditWorldReady(s, h.loadMs, t);
            }
          } else if (!h.isNew && !h.resuming) {
            maybeReturn(conn, cs, h);
          }
          // resuming with an unknown sid (the reload came after the grace): nothing is counted twice
        }
        send(conn, { t: 'funnel_ack' });
        return;
      }
      case 'funnel_ev': {
        const e = parseFunnelEv(msg);
        if (!e) { stats.invalid++; return; }
        const s = cs.session;
        if (!s || s.liveConn !== conn || cs.excluded) return;
        if (e.m === 'guide_talk' && hub?.campusGuide?.advertised !== true) return; // only while the Campus Guide is on
        if (e.m === 'world_ready') creditWorldReady(s, e.loadMs, t);
        else credit(s, e.m, t);
        return;
      }
      case 'funnel_fail': {
        const f = parseFunnelFailLive(msg);
        if (!f) { stats.invalid++; return; }
        const s = cs.session;
        if (!s || s.liveConn !== conn || cs.excluded) return;
        recordFail(s, f.reason);
        return;
      }
      default:
        stats.invalid++;
    }
  }

  function handleRaw(conn, data, isBinary) {
    if (closed || isBinary || conn.closing || conn.closed || conn.phase !== 'live') return false;
    const len = data?.length ?? data?.byteLength ?? 0;
    if (len > 4096) return false; // far beyond anything of ours: the hub's own limits deal with it
    const str = typeof data === 'string' ? data : data.toString('utf8');
    if (!T_RE.test(str)) return false;
    // only a parsed funnel_* object is ours: malformed JSON or another frame that merely contains the text goes to the hub
    let msg = null;
    try { msg = JSON.parse(str); } catch { return false; }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.t !== 'string' || !msg.t.startsWith('funnel_')) return false;
    const t = now();
    if (conn.buckets?.['*'] && !conn.buckets['*'].take(t)) return false; // a flood still scores at the hub
    conn.lastMsgAt = t;
    conn.bytesIn = (conn.bytesIn || 0) + len;
    if (hub?.stats) { hub.stats.msgsIn = (hub.stats.msgsIn || 0) + 1; hub.stats.bytesIn = (hub.stats.bytesIn || 0) + len; }
    stats.frames++;
    if (len > FUNNEL_MAX_FRAME) { stats.invalid++; return true; }
    try { handleLive(conn, msg, t); } catch (e) { logError('funnel_live', e); }
    return true;
  }

  function onJoin(conn) {
    if (closed || !conn || isAmbient(conn)) return;
    const cs = ensureState(conn, 'live');
    if (isExcludedConn(conn)) cs.excluded = true;
    if (cs.wrapped) return;
    const orig = conn.onMsg;
    if (orig && conn.ws) {
      conn.ws.off('message', orig);
      const wrapped = (data, isBinary) => {
        if (handleRaw(conn, data, isBinary)) return;
        orig(data, isBinary);
      };
      conn.onMsg = wrapped;
      conn.ws.on('message', wrapped);
      cs.wrapped = wrapped; cs.orig = orig;
      liveConns.add(conn);
    }
    send(conn, { t: 'funnel_cfg', on: true });
  }

  function onLeave(conn) {
    liveConns.delete(conn);
    const cs = stateOf(conn);
    if (!cs || closed) return;
    const s = cs.session;
    if (s && s.liveConn === conn) detachLive(s, conn, now());
  }

  function onState(conn, r, first) {
    if (closed || !r) return;
    const cs = stateOf(conn);
    if (!cs || cs.kind !== 'live') return;
    if (first || !cs.spawn || r.teleported) { cs.spawn = { x: r.x, z: r.z }; return; }
    const s = cs.session;
    if (!s || s.liveConn !== conn || s.excluded || s.ms.has('first_move')) return;
    if (Math.hypot(r.x - cs.spawn.x, r.z - cs.spawn.z) >= FIRST_MOVE_M) credit(s, 'first_move', now());
  }

  function liveSessionOf(conn) {
    const cs = stateOf(conn);
    const s = cs?.session;
    return s && s.liveConn === conn && !cs.excluded ? s : null;
  }

  function onChatEvent(ev, data) {
    if (closed) return;
    const conn = data?.conn || null;
    const t = now();
    ensureDay(t);
    switch (ev) {
      case 'auth': {
        if (!conn || typeof data.pid !== 'string') return;
        authInfo.set(conn, { pid: data.pid, created: Number(data.created || 0) });
        const cs = stateOf(conn);
        if (!cs) return;
        if (isExcludedConn(conn)) { excludeConn(conn); return; }
        const s = cs.session;
        if (s && !s.excluded) {
          const created = Number(data.created || 0);
          if (created > 0 && dayOf(created) < s.cohortDay) {
            markNotNew(s);
            if (dayOf(created) === dayBefore(today, 1)) creditReturn(conn, cs, `a:${data.pid}`, s.device);
          }
        }
        return;
      }
      case 'chat':
      case 'pm':
        credit(liveSessionOf(conn), 'first_chat', t);
        return;
      case 'account_new': {
        const s = liveSessionOf(conn);
        credit(s, 'signup_done', t);
        if (data?.unr) credit(s, 'unr_verified', t);
        return;
      }
      case 'unr_verified':
        credit(liveSessionOf(conn), 'unr_verified', t);
        return;
      default:
    }
  }

  function onYearEvent(ev, data) {
    if (closed) return;
    const conn = data?.conn || null;
    const t = now();
    ensureDay(t);
    switch (ev) {
      case 'class_start':
        credit(liveSessionOf(conn), 'first_class', t);
        return;
      case 'course_complete':
        credit(liveSessionOf(conn), 'first_course', t);
        return;
      case 'quest_deed': {
        const s = liveSessionOf(conn);
        credit(s, 'first_quest', t);
        credit(s, 'first_reward', t); // PLAY_FIRST: the first quest deed the server paid in a first session
        return;
      }
      case 'guest_save_new':
        if (conn && data?.holderId) guestInfo.set(conn, { holderId: String(data.holderId), created: t });
        return;
      case 'guest_holder_attached': {
        if (!conn || !data?.holderId) return;
        const created = Number(data.created || 0);
        guestInfo.set(conn, { holderId: String(data.holderId), created });
        const s = liveSessionOf(conn);
        if (s && created > 0 && dayOf(created) < s.cohortDay && !conn.account) {
          markNotNew(s);
          // as for a mid-session sign-in (case 'auth'): a guest save from yesterday is a next-day return
          const cs = stateOf(conn);
          if (cs && !isExcludedConn(conn) && dayOf(created) === dayBefore(today, 1)) {
            creditReturn(conn, cs, `g:${data.holderId}`, s.device);
          }
        }
        return;
      }
      default:
    }
  }

  function onErrandAccept(conn) {
    if (closed) return;
    credit(liveSessionOf(conn), 'first_quest', now());
  }

  /** server/campusguide sent this connection a Campus Guide chat reply. */
  function onGuideReply(conn) {
    if (closed) return;
    credit(liveSessionOf(conn), 'guide_chat', now());
  }

  /** Accrue play time, finalize sessions whose reconnect grace has run out, drop dead sockets. */
  function sweep(t = now()) {
    if (closed) return;
    ensureDay(t);
    for (const s of [...sessions.values()]) {
      const lc = s.liveConn;
      if (lc && (lc.closed || lc.closing) && hub?.conns?.get?.(lc.id) !== lc) detachLive(s, lc, t);
      for (const pc of [...s.preConns]) if (pc.closed) onPreHelloClose(pc);
      if (s.liveConn) accrue(s, t);
      if (!s.liveConn && !s.preConns.size && s.exitAt === null && !s.ended) s.exitAt = t + exitGraceMs;
      if (s.exitAt !== null && t >= s.exitAt) finalizeExit(s);
    }
  }

  /** Server shutdown: every open or grace-period session ends now (exits counted, retractions kept). */
  function finalizeAll(t = now()) {
    for (const s of [...sessions.values()]) {
      if (s.liveConn) accrue(s, t);
      finalizeExit(s);
    }
  }

  /** Pending deltas as {daily, exit, load, fail} rows; cleared. */
  function takeDeltas() {
    const out = { daily: [], exit: [], load: [], fail: [] };
    for (const [k, n] of deltas) {
      const [kind, day, device, key] = k.split('\u0000');
      if (out[kind] && n !== 0) out[kind].push({ day, device, key, n });
    }
    deltas.clear();
    return out;
  }
  /** Put back deltas a failed flush did not write. */
  function restoreDeltas(d) {
    if (!d) return;
    for (const kind of Object.keys(d)) for (const r of d[kind] || []) addDelta(kind, r.day, r.device, r.key, r.n);
  }
  function hasDeltas() { return deltas.size > 0; }

  const unState = hub?.onState?.((conn, r, first) => { try { onState(conn, r, first); } catch (e) { logError('funnel_state', e); } }) || (() => {});
  const timer = sweepMs > 0 ? setInterval(() => { try { sweep(now()); } catch (e) { logError('funnel_sweep', e); } }, sweepMs) : null;
  timer?.unref?.();

  const api = {
    advertised: true,
    stats,
    get activeSessions() { return sessions.size; },
    handlePreHello,
    onPreHelloClose,
    onJoin,
    onLeave,
    onState,
    onChatEvent,
    onYearEvent,
    onErrandAccept,
    onGuideReply,
    sweep,
    finalizeAll,
    takeDeltas,
    restoreDeltas,
    hasDeltas,
    close() {
      if (closed) return;
      closed = true;
      if (timer) clearInterval(timer);
      try { unState(); } catch {}
      for (const c of liveConns) {
        const cs = stateOf(c);
        if (cs?.wrapped && c.ws && c.onMsg === cs.wrapped) {
          try { c.ws.off('message', cs.wrapped); c.onMsg = cs.orig; c.ws.on('message', cs.orig); } catch { /* the socket is going */ }
        }
      }
      liveConns.clear();
      sessions.clear();
      visSessions.clear(); visFails.clear(); retKeys.clear(); retVis.clear(); pureUnclaimed.clear();
      if (hub && hub.funnel === api) hub.funnel = null;
    },
  };
  if (hub) hub.funnel = api;
  return api;
}
