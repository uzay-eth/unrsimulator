// Owner-only daily aggregate statistics module (server/stats).
// Off unless STATS_ENABLED=1. Stores only aggregate daily counts per Reno calendar day
// (America/Los_Angeles) in DATA_DIR/stats.sqlite (400-day retention) and writes an hourly
// summary snapshot to DATA_DIR/stats/latest.json. Adds no HTTP endpoint.
// With FUNNEL_STATS=1 as well, the anonymous first-session funnel (./funnel.js) is created here, its counters flushed
// in the same transaction as the daily rows, and GET /health says `funnel: true` (server/core/hub.js).
//
// Privacy: no IP addresses, IP hashes, emails, names, account IDs, holder IDs, or chat
// contents are ever written to stats.sqlite or latest.json. Within-day visitor deduplication
// uses a daily-rotating HMAC salt held in memory only and discarded on every Reno midnight.
import { createHmac, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { bool } from '../core/config.js';
import { capKey } from '../core/ip.js';
import { dataDir } from '../chat/store.js';
import { createRenoClock, dayAfter, dayBefore, renoDayStartOf, renoNextDayStart } from './time.js';
import { KEEP_DAYS_DEFAULT, emptyDayRow, openStatsStore, publicDayRow } from './store.js';
import { buildLatestPayload, writeLatestJson } from './report.js';
import { createFunnel, isFunnelEnabled } from './funnel.js';

const MAX_DAILY_KEYS = 100_000;
const DEFAULT_FLUSH_MS = 30_000;
const DEFAULT_LATEST_MS = 3_600_000;
// Ledger kinds that move Wolf Bucks between holders (not minted, not spent/burned).
const ECON_TRANSFER_KINDS = new Set(['buy', 'sale', 'merge_in', 'merge_out']);

export function isStatsEnabled(env = process.env) {
  return bool(env?.STATS_ENABLED, false);
}

export function attachStats(hub, env = process.env, opts = {}) {
  if (!opts.force && !isStatsEnabled(env)) return null;

  const now = opts.now || (() => (typeof hub?.now === 'function' ? hub.now() : Date.now()));
  const renoClock = createRenoClock();
  const keepDays = Math.max(1, Math.min(3650, Math.floor(Number(opts.keepDays ?? KEEP_DAYS_DEFAULT))));
  const flushIntervalMs = Math.max(0, Number(opts.flushIntervalMs ?? DEFAULT_FLUSH_MS));
  const latestIntervalMs = Math.max(0, Number(opts.latestIntervalMs ?? DEFAULT_LATEST_MS));

  const store = opts.store || openStatsStore({ env, file: opts.dbFile });
  const ownStore = !opts.store;
  const latestFile = opts.latestFile !== undefined
    ? opts.latestFile
    : (store.path === ':memory:' ? null : join(dataDir(env), 'stats', 'latest.json'));

  const logError = (where, err) => {
    try { hub?.log?.('stats_error', { where, err: String(err?.message || err).slice(0, 200) }); } catch {}
  };

  let closed = false;
  let dirty = false;
  let persistedDay = false;
  let latestDirty = false;
  let pendingPruneCutoff = null;
  let daySalt = randomBytes(32);

  // Incremental read-only sync state for ECON's econ_ledger table (lives in year.sqlite when ECON_ENABLED=1).
  let econDbRef = null;
  let econLedgerReady = false;
  let econStmt = null;
  let econWatermark = null;
  let econWatermarkDirty = false;

  // Rolled-over days waiting to commit to SQLite (retains counts across transient WAL write locks; bounded to keepDays).
  const pendingDays = new Map();

  // The first-session funnel (FUNNEL_STATS=1 on top of STATS_ENABLED=1; tests: opts.funnel = true | {options}).
  const funnelOn = opts.funnel === false ? false : (opts.funnel ? true : isFunnelEnabled(env));
  const funnel = funnelOn
    ? createFunnel({ hub, now, env, opts: typeof opts.funnel === 'object' && opts.funnel ? opts.funnel : {}, logError })
    : null;

  const t0 = now();
  const startInfo = renoClock(t0);
  pendingPruneCutoff = dayBefore(startInfo.day, keepDays - 1);

  const loadedStartDay = store.getDay(startInfo.day);
  let currentDay = loadedStartDay || emptyDayRow(startInfo.day);
  persistedDay = !!loadedStartDay;

  // In-memory tracking only (never persisted):
  // activeSessions: conn -> { conn, visKey, pid, tier, created, signedOut, guestHolderId, guestCreated, guestReturningKey, returningCounted, joinedAt, accruedAt }
  const activeSessions = new Map();
  // visState: visKey -> { activePure: Set<session>, leftPureCount: number, counted: boolean }
  const visState = new Map();
  // todayAccounts: pid -> 'student' | 'unr'
  const todayAccounts = new Map();
  // todayReturningAccounts: Set<'a:' + pid>
  const todayReturningAccounts = new Set();
  // guestRetState: 'g:' + holderId -> { active: Set<session>, leftCount: number, counted: boolean }
  const guestRetState = new Map();
  // connAuthInfo: WeakMap<conn, { pid, unr, created }>
  const connAuthInfo = new WeakMap();

  function isAmbient(conn) {
    if (!conn) return true;
    try { return !!hub?.isAmbient?.(conn); } catch { return false; }
  }

  function visitorKeyOf(conn) {
    const raw = conn.capKey || capKey(conn.ip || '');
    const src = raw && raw !== 'unknown' ? `ip:${raw}` : `conn:${conn.ownerNonce || conn.id || 'anon'}`;
    return createHmac('sha256', daySalt).update(src).digest('hex').slice(0, 24);
  }

  function isConnUnr(conn, pid) {
    const info = connAuthInfo.get(conn);
    if (info && info.pid === pid) return !!info.unr;
    if (conn.meta?.s2?.account && conn.meta.s2.account.pid === pid) return !!conn.meta.s2.account.unr;
    if (hub?.auth && typeof hub.auth.isUnr === 'function') return !!hub.auth.isUnr(conn);
    if (hub?.chat && typeof hub.chat.isUnrConn === 'function') return !!hub.chat.isUnrConn(conn);
    return false;
  }

  function accountCreatedOf(conn, pid) {
    const info = connAuthInfo.get(conn);
    if (info && info.pid === pid && info.created > 0) return info.created;
    try {
      const row = hub?.chat?._internals?.store?.q?.accByPid?.get(pid);
      if (row && Number(row.created) > 0) return Number(row.created);
    } catch {}
    return 0;
  }

  function recordPeak(hour) {
    const cur = activeSessions.size;
    if (cur > currentDay.peak_concurrent) {
      currentDay.peak_concurrent = cur;
      currentDay.peak_hour = hour;
      dirty = true;
    }
  }

  function isEarlierDay(createdMs) {
    return createdMs > 0 && renoClock(createdMs).day < currentDay.day;
  }

  function maybeCountReturningAccount(session, pid, createdMs) {
    if (!pid || !isEarlierDay(createdMs)) return;
    const key = `a:${pid}`;
    if (todayReturningAccounts.has(key)) {
      session.returningCounted = true;
      return;
    }
    if (session.returningCounted) {
      if (todayReturningAccounts.size < MAX_DAILY_KEYS) todayReturningAccounts.add(key);
      return;
    }
    if (todayReturningAccounts.size < MAX_DAILY_KEYS) todayReturningAccounts.add(key);
    session.returningCounted = true;
    currentDay.returning_players++;
    dirty = true;
  }

  function maybeCountReturningGuest(session, holderId, createdMs) {
    if (!holderId || !isEarlierDay(createdMs) || session.pid || session.returningCounted) return;
    const key = `g:${holderId}`;
    let st = guestRetState.get(key);
    if (!st) {
      if (guestRetState.size >= MAX_DAILY_KEYS) return;
      st = { active: new Set(), leftCount: 0, counted: false };
      guestRetState.set(key, st);
    }
    st.active.add(session);
    session.guestReturningKey = key;
    if (!st.counted) {
      st.counted = true;
      currentDay.returning_players++;
      dirty = true;
    }
    session.returningCounted = true;
  }

  function releaseGuestReturningOnLeave(session) {
    if (!session.guestReturningKey) return;
    const st = guestRetState.get(session.guestReturningKey);
    if (st) {
      st.active.delete(session);
      st.leftCount++;
    }
    session.guestReturningKey = null;
  }

  function countVisitorSession(session) {
    const vk = session.visKey;
    let st = visState.get(vk);
    if (!st) {
      if (visState.size >= MAX_DAILY_KEYS) return;
      st = { activePure: new Set(), leftPureCount: 0, counted: false };
      visState.set(vk, st);
    }
    st.activePure.add(session);
    if (!st.counted) {
      st.counted = true;
      currentDay.distinct_visitors++;
      currentDay.distinct_players++;
      dirty = true;
    }
  }

  function countAccount(pid, tier) {
    const prev = todayAccounts.get(pid);
    if (!prev) {
      if (todayAccounts.size < MAX_DAILY_KEYS) todayAccounts.set(pid, tier);
      if (tier === 'unr') currentDay.distinct_unr++;
      else currentDay.distinct_students++;
      currentDay.distinct_players++;
      dirty = true;
    } else if (prev === 'student' && tier === 'unr') {
      todayAccounts.set(pid, 'unr');
      currentDay.distinct_students = Math.max(0, currentDay.distinct_students - 1);
      currentDay.distinct_unr++;
      dirty = true;
    }
  }

  function promoteSessionToAccount(session, pid, tier, createdMs) {
    // If this session was previously counted only as a pure visitor today and no other
    // pure-visitor session used that same visitor hash today, promote that visitor slot.
    if (!session.pid && session.visKey) {
      const st = visState.get(session.visKey);
      if (st) {
        st.activePure.delete(session);
        if (st.counted && st.activePure.size === 0 && st.leftPureCount === 0) {
          st.counted = false;
          currentDay.distinct_visitors = Math.max(0, currentDay.distinct_visitors - 1);
          currentDay.distinct_players = Math.max(0, currentDay.distinct_players - 1);
          dirty = true;
        }
      }
    }
    if (session.pid && session.pid !== pid) {
      session.returningCounted = false;
    }
    session.pid = pid;
    session.signedOut = false;
    session.tier = tier;
    if (createdMs > 0) session.created = createdMs;
    countAccount(pid, tier);

    // Reconcile any temporary returning-guest count on this session with the account.
    if (session.guestReturningKey) {
      const gr = guestRetState.get(session.guestReturningKey);
      if (gr) gr.active.delete(session);
      const acctKey = `a:${pid}`;
      const acctReturning = isEarlierDay(session.created);
      if (acctReturning) {
        if (todayReturningAccounts.has(acctKey)) {
          // Account was already counted as returning earlier today: retract this session's
          // sole guest returning count so the same person is not counted twice.
          if (gr && gr.counted && gr.active.size === 0 && gr.leftCount === 0) {
            gr.counted = false;
            currentDay.returning_players = Math.max(0, currentDay.returning_players - 1);
            dirty = true;
          }
        } else {
          // Transfer returning ownership from the guest key to the account key (count stays 1).
          if (todayReturningAccounts.size < MAX_DAILY_KEYS) todayReturningAccounts.add(acctKey);
          if (gr && gr.counted && gr.active.size === 0 && gr.leftCount === 0) {
            gr.counted = false;
          }
        }
      }
      session.guestReturningKey = null;
      session.returningCounted = true;
    } else {
      maybeCountReturningAccount(session, pid, session.created);
    }
  }

  function queueCurrentDayForFlush(t, cutoffDay) {
    if (!dirty && persistedDay) return;
    if (cutoffDay && currentDay.day < cutoffDay) return;
    pendingDays.set(currentDay.day, { ...currentDay, updated_at: t });
    while (pendingDays.size > keepDays) {
      const oldest = pendingDays.keys().next().value;
      if (oldest === undefined) break;
      pendingDays.delete(oldest);
    }
    dirty = false;
  }

  function prunePendingMemory(cutoffDay) {
    if (!cutoffDay) return;
    for (const day of pendingDays.keys()) {
      if (day < cutoffDay) pendingDays.delete(day);
    }
  }

  function resetDailyMemory() {
    daySalt = randomBytes(32);
    visState.clear();
    todayAccounts.clear();
    todayReturningAccounts.clear();
    guestRetState.clear();
  }

  function loadOrEmptyDay(dayStr) {
    const queued = pendingDays.get(dayStr);
    if (queued) {
      pendingDays.delete(dayStr);
      persistedDay = false;
      dirty = true;
      return { ...queued };
    }
    const existing = store.getDay(dayStr);
    persistedDay = !!existing;
    dirty = false;
    return existing || emptyDayRow(dayStr);
  }

  function reseedActiveSessionsForNewDay() {
    for (const session of activeSessions.values()) {
      session.returningCounted = false;
      session.guestReturningKey = null;
      // Use session.pid + session.signedOut rather than conn.account: on disconnect at midnight,
      // chat.onLeave() clears conn.account before hub leaveHooks fire.
      if (session.pid && !session.signedOut) {
        const tier = isConnUnr(session.conn, session.pid) ? 'unr' : 'student';
        session.tier = tier;
        session.visKey = null;
        countAccount(session.pid, tier);
        maybeCountReturningAccount(session, session.pid, session.created);
      } else {
        session.pid = null;
        session.signedOut = false;
        session.tier = 'visitor';
        session.visKey = visitorKeyOf(session.conn);
        countVisitorSession(session);
        if (session.guestHolderId && session.guestCreated > 0) {
          maybeCountReturningGuest(session, session.guestHolderId, session.guestCreated);
        }
      }
    }
    recordPeak(0);
  }

  function ensureDay(t) {
    const info = renoClock(t);
    if (info.day === currentDay.day) return info;
    if (info.day < currentDay.day) return { day: currentDay.day, hour: info.hour };

    const cutoff = dayBefore(info.day, keepDays - 1);
    let rolled = false;

    if (activeSessions.size === 0) {
      if (dirty) queueCurrentDayForFlush(t, cutoff);
      resetDailyMemory();
      currentDay = loadOrEmptyDay(info.day);
      rolled = true;
    } else {
      let steps = 0;
      while (currentDay.day < info.day && steps < keepDays) {
        const nextMid = renoNextDayStart(currentDay.day);
        for (const session of activeSessions.values()) {
          const delta = Math.max(0, nextMid - session.accruedAt);
          if (delta > 0) {
            currentDay.play_ms += delta;
            dirty = true;
          }
          if (nextMid > session.accruedAt) session.accruedAt = nextMid;
        }
        queueCurrentDayForFlush(nextMid, cutoff);
        const nextDay = dayAfter(currentDay.day, 1);
        resetDailyMemory();
        currentDay = loadOrEmptyDay(nextDay);
        reseedActiveSessionsForNewDay();
        rolled = true;
        steps++;
      }
      if (currentDay.day < info.day) {
        // Large clock jump beyond retention window: jump straight to target day.
        const dayStart = renoDayStartOf(info.day);
        resetDailyMemory();
        currentDay = loadOrEmptyDay(info.day);
        for (const session of activeSessions.values()) {
          if (dayStart > session.accruedAt) session.accruedAt = dayStart;
        }
        reseedActiveSessionsForNewDay();
        rolled = true;
      }
    }

    if (rolled) {
      prunePendingMemory(cutoff);
      if (!pendingPruneCutoff || cutoff > pendingPruneCutoff) pendingPruneCutoff = cutoff;
      latestDirty = true;
    }
    return info;
  }

  function accrueActiveSessions(t) {
    // Drop any stale sessions whose socket was already removed from hub.conns without leave.
    for (const [conn, session] of [...activeSessions]) {
      if (hub?.conns && conn.id && hub.conns.get(conn.id) !== conn && (conn.closing || conn.closed)) {
        const delta = Math.max(0, t - session.accruedAt);
        if (delta > 0) { currentDay.play_ms += delta; dirty = true; }
        activeSessions.delete(conn);
        if (!session.pid && session.visKey) {
          const st = visState.get(session.visKey);
          if (st) { st.activePure.delete(session); st.leftPureCount++; }
        }
        releaseGuestReturningOnLeave(session);
        continue;
      }
      const delta = Math.max(0, t - session.accruedAt);
      if (delta > 0) {
        currentDay.play_ms += delta;
        session.accruedAt = t;
        dirty = true;
      }
    }
  }

  function syncEconLedger(t) {
    const db = hub?.year?.store?.db || null;
    if (!db || db.isOpen === false) return;
    try {
      if (db !== econDbRef || (!econLedgerReady && hub?.econ)) {
        econDbRef = db;
        const hasTbl = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'econ_ledger'").get();
        if (hasTbl) {
          econLedgerReady = true;
          econStmt = db.prepare(
            "SELECT id, at, kind, silver_delta, qty_delta FROM econ_ledger WHERE id > ? AND (silver_delta != 0 OR (kind = 'chest_open' AND qty_delta < 0)) ORDER BY id ASC",
          );
          if (econWatermark === null) {
            const saved = store.getMeta?.('last_econ_ledger_id');
            if (saved && /^\d+$/.test(saved)) {
              econWatermark = Number(saved);
            } else {
              const startMs = renoDayStartOf(currentDay.day);
              const pre = db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM econ_ledger WHERE at < ?').get(startMs);
              econWatermark = Number(pre?.n || 0);
              econWatermarkDirty = true;
            }
          }
        } else {
          econLedgerReady = false;
          econStmt = null;
        }
      }
      if (!econLedgerReady || !econStmt || econWatermark === null) return;
      const rows = econStmt.all(econWatermark);
      if (!rows.length) return;
      const cutoff = dayBefore(currentDay.day, keepDays - 1);
      let maxId = econWatermark;
      for (const r of rows) {
        const id = Number(r.id);
        if (id > maxId) maxId = id;
        const atMs = Number(r.at);
        if (!Number.isFinite(atMs)) continue;
        const day = renoClock(atMs).day;
        if (day < cutoff) continue;
        let minted = 0;
        let spent = 0;
        let chests = 0;
        const sd = Number(r.silver_delta || 0);
        if (sd !== 0 && !ECON_TRANSFER_KINDS.has(r.kind)) {
          if (sd > 0) minted = sd;
          else spent = -sd;
        }
        const qd = Number(r.qty_delta || 0);
        if (r.kind === 'chest_open' && qd < 0) chests = -qd;
        if (!minted && !spent && !chests) continue;
        if (day === currentDay.day) {
          currentDay.wb_minted += minted;
          currentDay.wb_spent += spent;
          currentDay.chests_opened += chests;
          dirty = true;
        } else {
          const target = pendingDays.get(day) || store.getDay(day) || emptyDayRow(day);
          target.wb_minted += minted;
          target.wb_spent += spent;
          target.chests_opened += chests;
          target.updated_at = t;
          pendingDays.set(day, target);
          while (pendingDays.size > keepDays) {
            const oldest = pendingDays.keys().next().value;
            if (oldest === undefined) break;
            pendingDays.delete(oldest);
          }
        }
      }
      if (maxId > econWatermark) {
        econWatermark = maxId;
        econWatermarkDirty = true;
      }
    } catch (e) {
      logError('econ_sync', e);
    }
  }

  function flush(t = now()) {
    if (closed) return;
    ensureDay(t);
    accrueActiveSessions(t);
    syncEconLedger(t);
    if (funnel) { try { funnel.sweep(t); } catch (e) { logError('funnel_sweep', e); } }
    const cutoff = dayBefore(currentDay.day, keepDays - 1);
    prunePendingMemory(cutoff);
    const includeCurrent = (dirty || !persistedDay) && currentDay.day >= cutoff;
    const rowsToWrite = [...pendingDays.values()];
    if (includeCurrent) {
      currentDay.updated_at = t;
      rowsToWrite.push(currentDay);
    }
    const meta = econWatermarkDirty && econWatermark !== null ? { last_econ_ledger_id: String(econWatermark) } : null;
    const funnelDeltas = funnel?.hasDeltas() ? funnel.takeDeltas() : null;
    if (!rowsToWrite.length && !pendingPruneCutoff && !meta && !funnelDeltas) return;
    try {
      store.flushBatch(rowsToWrite, pendingPruneCutoff, meta, funnelDeltas, t);
      pendingDays.clear();
      pendingPruneCutoff = null;
      econWatermarkDirty = false;
      if (includeCurrent) {
        persistedDay = true;
        dirty = false;
      }
    } catch (e) {
      funnel?.restoreDeltas(funnelDeltas);
      logError('flush_batch', e);
    }
  }

  function writeLatestNow(t = now()) {
    if (!latestFile) return null;
    flush(t);
    const min30 = dayBefore(currentDay.day, 29);
    const rows = store.listSince(min30);
    const payload = buildLatestPayload({
      rows,
      today: currentDay.day,
      nowMs: t,
      onlineReal: activeSessions.size,
      onlineAmbient: hub?.bots?.size || 0,
    });
    writeLatestJson(latestFile, payload);
    latestDirty = false;
    return payload;
  }

  // ---- event handlers ----
  function onJoin(conn) {
    if (closed || isAmbient(conn) || activeSessions.has(conn)) return;
    bindModules();
    const t = now();
    const { hour } = ensureDay(t);
    const pid = conn.account?.pid || null;
    const session = {
      conn,
      visKey: pid ? null : visitorKeyOf(conn),
      pid,
      tier: pid ? (isConnUnr(conn, pid) ? 'unr' : 'student') : 'visitor',
      created: pid ? accountCreatedOf(conn, pid) : 0,
      signedOut: false,
      guestHolderId: null,
      guestCreated: 0,
      guestReturningKey: null,
      returningCounted: false,
      joinedAt: t,
      accruedAt: t,
    };
    activeSessions.set(conn, session);
    if (pid) {
      countAccount(pid, session.tier);
      maybeCountReturningAccount(session, pid, session.created);
    } else {
      countVisitorSession(session);
    }
    recordPeak(hour);
  }

  function onLeave(conn) {
    if (closed || isAmbient(conn)) return;
    const session = activeSessions.get(conn);
    if (!session) return;
    const t = now();
    ensureDay(t);
    const delta = Math.max(0, t - session.accruedAt);
    if (delta > 0) {
      currentDay.play_ms += delta;
      dirty = true;
    }
    activeSessions.delete(conn);
    if (!session.pid && session.visKey) {
      const st = visState.get(session.visKey);
      if (st) {
        st.activePure.delete(session);
        st.leftPureCount++;
      }
    }
    releaseGuestReturningOnLeave(session);
    if (conn.closeReason === 'session_replaced') {
      currentDay.session_replaced++;
      dirty = true;
    }
  }

  function onChatEvent(ev, data) {
    if (closed) return;
    if (funnel) { try { funnel.onChatEvent(ev, data); } catch (e) { logError('funnel_chat', e); } }
    const t = now();
    ensureDay(t);
    switch (ev) {
      case 'chat':
        currentDay.chat_messages++;
        dirty = true;
        break;
      case 'pm':
        currentDay.pm_messages++;
        dirty = true;
        break;
      case 'account_new':
        if (data?.unr) currentDay.new_accounts_unr++;
        else currentDay.new_accounts_non_unr++;
        dirty = true;
        break;
      case 'auth': {
        const conn = data?.conn;
        const pid = data?.pid;
        if (!conn || typeof pid !== 'string') break;
        const unr = !!data.unr;
        const created = Number(data.created || 0);
        connAuthInfo.set(conn, { pid, unr, created });
        const session = activeSessions.get(conn);
        if (session) {
          promoteSessionToAccount(session, pid, unr ? 'unr' : 'student', created);
        }
        break;
      }
      case 'sign_out': {
        const conn = data?.conn;
        const session = conn ? activeSessions.get(conn) : null;
        if (session) session.signedOut = true;
        break;
      }
      case 'unr_verified': {
        const pid = data?.pid;
        if (typeof pid !== 'string') break;
        const conn = data?.conn;
        if (conn) {
          const prev = connAuthInfo.get(conn);
          connAuthInfo.set(conn, { pid, unr: true, created: prev?.created || accountCreatedOf(conn, pid) });
        }
        const session = conn ? activeSessions.get(conn) : null;
        if (session) {
          promoteSessionToAccount(session, pid, 'unr', session.created || accountCreatedOf(conn, pid));
        } else {
          countAccount(pid, 'unr');
        }
        break;
      }
      default:
        break;
    }
  }

  function onYearEvent(ev, data) {
    if (closed) return;
    if (funnel) { try { funnel.onYearEvent(ev, data); } catch (e) { logError('funnel_year', e); } }
    const t = now();
    ensureDay(t);
    switch (ev) {
      case 'guest_save_new':
        currentDay.new_guest_saves++;
        dirty = true;
        if (data?.conn && data?.holderId) {
          const session = activeSessions.get(data.conn);
          if (session) {
            session.guestHolderId = data.holderId;
            session.guestCreated = t;
          }
        }
        break;
      case 'guest_holder_attached': {
        const conn = data?.conn;
        const holderId = data?.holderId;
        const created = Number(data?.created || 0);
        if (conn && holderId) {
          const session = activeSessions.get(conn);
          if (session) {
            session.guestHolderId = holderId;
            session.guestCreated = created;
            maybeCountReturningGuest(session, holderId, created);
          }
        }
        break;
      }
      case 'class_start':
        currentDay.classes_started++;
        dirty = true;
        break;
      case 'class_finish':
        currentDay.classes_finished++;
        dirty = true;
        break;
      case 'quest_deed':
        currentDay.quest_deeds++;
        dirty = true;
        break;
      default:
        break;
    }
  }

  const safe = (where, fn) => (...args) => {
    try { return fn(...args); } catch (e) { logError(where, e); }
  };

  let boundChat = null;
  let offChat = null;
  let boundYear = null;
  let offYear = null;

  function bindModules() {
    const chat = hub?.chat || null;
    if (chat !== boundChat) {
      try { offChat?.(); } catch {}
      offChat = null;
      boundChat = chat;
      if (chat && typeof chat.onEvent === 'function') {
        offChat = chat.onEvent(safe('chat_event', onChatEvent));
      }
    }
    const year = hub?.year || null;
    if (year !== boundYear) {
      try { offYear?.(); } catch {}
      offYear = null;
      boundYear = year;
      if (year && typeof year.onEvent === 'function') {
        offYear = year.onEvent(safe('year_event', onYearEvent));
      }
    }
  }

  const unJoin = hub?.onJoin?.(safe('onJoin', onJoin)) || (() => {});
  const unLeave = hub?.onLeave?.(safe('onLeave', onLeave)) || (() => {});
  const unFunnelJoin = funnel ? (hub?.onJoin?.(safe('funnel_join', funnel.onJoin)) || (() => {})) : () => {};
  const unFunnelLeave = funnel ? (hub?.onLeave?.(safe('funnel_leave', funnel.onLeave)) || (() => {})) : () => {};
  bindModules();

  // Track any real connections that joined before attachStats() ran.
  if (hub?.conns) {
    for (const c of hub.conns.values()) {
      safe('onJoin_existing', onJoin)(c);
      if (funnel) safe('funnel_join_existing', funnel.onJoin)(c);
    }
  }

  // Initial flush and latest.json snapshot on startup.
  try { flush(now()); } catch (e) { logError('flush_start', e); }
  if (latestFile) {
    try { writeLatestNow(now()); } catch (e) { logError('latest_start', e); }
  }

  const flushTimer = flushIntervalMs > 0
    ? setInterval(() => {
        if (closed) return;
        try {
          bindModules();
          const t = now();
          flush(t);
          if (latestDirty && latestFile) writeLatestNow(t);
        } catch (e) { logError('flush_timer', e); }
      }, flushIntervalMs)
    : null;
  flushTimer?.unref?.();

  const latestTimer = latestFile && latestIntervalMs > 0
    ? setInterval(() => {
        if (closed) return;
        try { bindModules(); writeLatestNow(now()); } catch (e) { logError('latest_timer', e); }
      }, latestIntervalMs)
    : null;
  latestTimer?.unref?.();

  try { hub?.log?.('stats_loaded', { on: true, keepDays, latest: !!latestFile, funnel: !!funnel }); } catch {}

  const api = {
    store,
    latestFile,
    keepDays,
    funnel,
    flush(t = now()) { flush(t); },
    writeLatest(t = now()) { return writeLatestNow(t); },
    snapshot(t = now()) {
      flush(t);
      return publicDayRow(currentDay);
    },
    close() {
      if (closed) return;
      const t = now();
      try {
        ensureDay(t);
        for (const session of activeSessions.values()) {
          const delta = Math.max(0, t - session.accruedAt);
          if (delta > 0) {
            currentDay.play_ms += delta;
            dirty = true;
          }
        }
        activeSessions.clear();
        syncEconLedger(t);
        // every open and grace-period first session ends now; its exit goes in the same transaction
        if (funnel) { try { funnel.finalizeAll(t); } catch (e) { logError('funnel_close', e); } }
        const cutoff = dayBefore(currentDay.day, keepDays - 1);
        prunePendingMemory(cutoff);
        const rowsToWrite = [...pendingDays.values()];
        if (currentDay.day >= cutoff) {
          currentDay.updated_at = t;
          rowsToWrite.push(currentDay);
        }
        const meta = econWatermarkDirty && econWatermark !== null ? { last_econ_ledger_id: String(econWatermark) } : null;
        const funnelDeltas = funnel?.hasDeltas() ? funnel.takeDeltas() : null;
        if (rowsToWrite.length || pendingPruneCutoff || meta || funnelDeltas) {
          store.flushBatch(rowsToWrite, pendingPruneCutoff, meta, funnelDeltas, t);
          pendingDays.clear();
          pendingPruneCutoff = null;
          econWatermarkDirty = false;
          persistedDay = true;
          dirty = false;
        }
        if (latestFile) {
          const min30 = dayBefore(currentDay.day, 29);
          const rows = store.listSince(min30);
          writeLatestJson(latestFile, buildLatestPayload({
            rows,
            today: currentDay.day,
            nowMs: t,
            onlineReal: 0,
            onlineAmbient: hub?.bots?.size || 0,
          }));
        }
      } catch (e) {
        logError('close', e);
      }
      closed = true;
      if (flushTimer) clearInterval(flushTimer);
      if (latestTimer) clearInterval(latestTimer);
      try { unJoin(); } catch {}
      try { unLeave(); } catch {}
      try { unFunnelJoin(); } catch {}
      try { unFunnelLeave(); } catch {}
      try { funnel?.close(); } catch {}
      try { offChat?.(); } catch {}
      try { offYear?.(); } catch {}
      offChat = null;
      offYear = null;
      boundChat = null;
      boundYear = null;
      visState.clear();
      todayAccounts.clear();
      todayReturningAccounts.clear();
      guestRetState.clear();
      pendingDays.clear();
      if (ownStore) store.close();
    },
  };

  if (hub) hub.ownerStats = api;
  return api;
}
