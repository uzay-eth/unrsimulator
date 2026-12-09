// Owner-only daily aggregate statistics store (DATA_DIR/stats.sqlite; node:sqlite).
// Stores ONLY daily aggregate counters per Reno calendar day (America/Los_Angeles).
// Never stores IP addresses, IP hashes, emails, names, account IDs, holder IDs, or chat content.
// WAL mode, 0600 permissions, 400-day retention.
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, closeSync, existsSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir, ensureDataDir } from '../chat/store.js';
import { isDayKey } from './time.js';

export const KEEP_DAYS_DEFAULT = 400;

const MIGRATIONS = [
  `
  CREATE TABLE stats_daily (
    day TEXT PRIMARY KEY,
    distinct_players INTEGER NOT NULL DEFAULT 0,
    distinct_visitors INTEGER NOT NULL DEFAULT 0,
    distinct_students INTEGER NOT NULL DEFAULT 0,
    distinct_unr INTEGER NOT NULL DEFAULT 0,
    new_accounts_non_unr INTEGER NOT NULL DEFAULT 0,
    new_accounts_unr INTEGER NOT NULL DEFAULT 0,
    new_guest_saves INTEGER NOT NULL DEFAULT 0,
    returning_players INTEGER NOT NULL DEFAULT 0,
    peak_concurrent INTEGER NOT NULL DEFAULT 0,
    peak_hour INTEGER,
    play_ms INTEGER NOT NULL DEFAULT 0,
    classes_started INTEGER NOT NULL DEFAULT 0,
    classes_finished INTEGER NOT NULL DEFAULT 0,
    quest_deeds INTEGER NOT NULL DEFAULT 0,
    chat_messages INTEGER NOT NULL DEFAULT 0,
    pm_messages INTEGER NOT NULL DEFAULT 0,
    session_replaced INTEGER NOT NULL DEFAULT 0,
    wb_minted INTEGER NOT NULL DEFAULT 0,
    wb_spent INTEGER NOT NULL DEFAULT 0,
    chests_opened INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE stats_meta (
    k TEXT PRIMARY KEY,
    v TEXT NOT NULL
  );
  `,
  // v2: anonymous first-session funnel (FUNNEL_STATS=1; docs/designs/first-session-funnel.md §4). Aggregate integer
  // counters keyed by (Reno day, device class, enum) only: no person, address, session id or account is ever stored.
  `
  CREATE TABLE stats_funnel_daily (
    day        TEXT NOT NULL,
    device     TEXT NOT NULL CHECK (device IN ('phone', 'desktop')),
    milestone  TEXT NOT NULL,
    count      INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, device, milestone)
  ) WITHOUT ROWID;
  CREATE TABLE stats_funnel_exit (
    day        TEXT NOT NULL,
    device     TEXT NOT NULL CHECK (device IN ('phone', 'desktop')),
    milestone  TEXT NOT NULL,
    count      INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, device, milestone)
  ) WITHOUT ROWID;
  CREATE TABLE stats_funnel_load (
    day        TEXT NOT NULL,
    device     TEXT NOT NULL CHECK (device IN ('phone', 'desktop')),
    bucket     TEXT NOT NULL,
    count      INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, device, bucket)
  ) WITHOUT ROWID;
  CREATE TABLE stats_funnel_fail (
    day        TEXT NOT NULL,
    device     TEXT NOT NULL CHECK (device IN ('phone', 'desktop')),
    reason     TEXT NOT NULL CHECK (reason IN ('webgl_unsupported', 'asset_error', 'ws_disconnect_before_ready')),
    count      INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, device, reason)
  ) WITHOUT ROWID;
  `,
];

/** Funnel tables: logical name -> [table, key column]. */
export const FUNNEL_TABLES = Object.freeze({
  daily: Object.freeze(['stats_funnel_daily', 'milestone']),
  exit: Object.freeze(['stats_funnel_exit', 'milestone']),
  load: Object.freeze(['stats_funnel_load', 'bucket']),
  fail: Object.freeze(['stats_funnel_fail', 'reason']),
});
const FUNNEL_KINDS = Object.keys(FUNNEL_TABLES);
const FUNNEL_DEVICE_SET = new Set(['phone', 'desktop']);
const FUNNEL_KEY_RE = /^[a-z0-9_:-]{1,32}$/;

/** Keep only well-formed funnel delta rows {day, device, key, n} (n: a non-zero integer). */
function cleanFunnelDeltas(list) {
  const out = [];
  for (const r of list || []) {
    if (!r || !isDayKey(r.day) || !FUNNEL_DEVICE_SET.has(r.device) || typeof r.key !== 'string' || !FUNNEL_KEY_RE.test(r.key)) continue;
    const n = Number(r.n);
    if (!Number.isInteger(n) || n === 0) continue;
    out.push({ day: r.day, device: r.device, key: r.key, n });
  }
  return out;
}

/** Empty funnel window (what a v1 database or an empty one reads as). */
export function emptyFunnelWindow() {
  return { daily: [], exit: [], load: [], fail: [] };
}

const INT_FIELDS = [
  'distinct_players',
  'distinct_visitors',
  'distinct_students',
  'distinct_unr',
  'new_accounts_non_unr',
  'new_accounts_unr',
  'new_guest_saves',
  'returning_players',
  'peak_concurrent',
  'play_ms',
  'classes_started',
  'classes_finished',
  'quest_deeds',
  'chat_messages',
  'pm_messages',
  'session_replaced',
  'wb_minted',
  'wb_spent',
  'chests_opened',
  'updated_at',
];

function nonNegInt(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function validHour(v) {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 23 ? n : null;
}

/** Zero-initialized internal daily row. */
export function emptyDayRow(day) {
  return {
    day,
    distinct_players: 0,
    distinct_visitors: 0,
    distinct_students: 0,
    distinct_unr: 0,
    new_accounts_non_unr: 0,
    new_accounts_unr: 0,
    new_guest_saves: 0,
    returning_players: 0,
    peak_concurrent: 0,
    peak_hour: null,
    play_ms: 0,
    classes_started: 0,
    classes_finished: 0,
    quest_deeds: 0,
    chat_messages: 0,
    pm_messages: 0,
    session_replaced: 0,
    wb_minted: 0,
    wb_spent: 0,
    chests_opened: 0,
    updated_at: 0,
  };
}

/** Normalize a raw SQLite row into a clean internal daily object. */
export function normalizeDayRow(raw) {
  if (!raw || !isDayKey(raw.day)) return null;
  const out = emptyDayRow(raw.day);
  for (const k of INT_FIELDS) out[k] = nonNegInt(raw[k]);
  out.peak_hour = out.peak_concurrent > 0 ? validHour(raw.peak_hour) : null;
  return out;
}

/** Convert an internal DB row to the clean JSON reporting shape. */
export function publicDayRow(row) {
  const r = normalizeDayRow(row) || emptyDayRow(row?.day || '');
  return {
    day: r.day,
    distinctPlayers: r.distinct_players,
    visitors: r.distinct_visitors,
    students: r.distinct_students,
    unrVerified: r.distinct_unr,
    newAccountsNonUnr: r.new_accounts_non_unr,
    newAccountsUnr: r.new_accounts_unr,
    newGuestSaves: r.new_guest_saves,
    returningPlayers: r.returning_players,
    peakConcurrent: r.peak_concurrent,
    peakHour: r.peak_hour,
    playMinutes: Math.round((r.play_ms / 60_000) * 10) / 10,
    classesStarted: r.classes_started,
    classesFinished: r.classes_finished,
    questDeeds: r.quest_deeds,
    chatMessages: r.chat_messages,
    pmMessages: r.pm_messages,
    sessionReplaced: r.session_replaced,
    wbMinted: r.wb_minted,
    wbSpent: r.wb_spent,
    chestsOpened: r.chests_opened,
  };
}

/** Aggregate a list of internal day rows: sums additive counts and takes max peak concurrency. */
export function summarizeDays(rows) {
  let distinctPlayers = 0;
  let visitors = 0;
  let students = 0;
  let unrVerified = 0;
  let newAccountsNonUnr = 0;
  let newAccountsUnr = 0;
  let newGuestSaves = 0;
  let returningPlayers = 0;
  let peakConcurrent = 0;
  let peakHour = null;
  let peakDay = null;
  let playMs = 0;
  let classesStarted = 0;
  let classesFinished = 0;
  let questDeeds = 0;
  let chatMessages = 0;
  let pmMessages = 0;
  let sessionReplaced = 0;
  let wbMinted = 0;
  let wbSpent = 0;
  let chestsOpened = 0;

  for (const raw of rows || []) {
    const r = normalizeDayRow(raw);
    if (!r) continue;
    distinctPlayers += r.distinct_players;
    visitors += r.distinct_visitors;
    students += r.distinct_students;
    unrVerified += r.distinct_unr;
    newAccountsNonUnr += r.new_accounts_non_unr;
    newAccountsUnr += r.new_accounts_unr;
    newGuestSaves += r.new_guest_saves;
    returningPlayers += r.returning_players;
    if (r.peak_concurrent > peakConcurrent) {
      peakConcurrent = r.peak_concurrent;
      peakHour = r.peak_hour;
      peakDay = r.day;
    }
    playMs += r.play_ms;
    classesStarted += r.classes_started;
    classesFinished += r.classes_finished;
    questDeeds += r.quest_deeds;
    chatMessages += r.chat_messages;
    pmMessages += r.pm_messages;
    sessionReplaced += r.session_replaced;
    wbMinted += r.wb_minted;
    wbSpent += r.wb_spent;
    chestsOpened += r.chests_opened;
  }

  return {
    days: (rows || []).length,
    distinctPlayerDays: distinctPlayers,
    visitorDays: visitors,
    studentDays: students,
    unrVerifiedDays: unrVerified,
    newAccountsNonUnr,
    newAccountsUnr,
    newGuestSaves,
    returningPlayerDays: returningPlayers,
    peakConcurrent,
    peakHour,
    peakDay,
    playMinutes: Math.round((playMs / 60_000) * 10) / 10,
    classesStarted,
    classesFinished,
    questDeeds,
    chatMessages,
    pmMessages,
    sessionReplaced,
    wbMinted,
    wbSpent,
    chestsOpened,
  };
}

export function statsDbPath(env = process.env) {
  return join(dataDir(env), 'stats.sqlite');
}

/**
 * Open DATA_DIR/stats.sqlite (or an explicit `file` / `':memory:'`).
 * When `readOnly: true` and the file does not exist on disk, returns `null` without creating anything.
 */
export function openStatsStore({ env = process.env, file, readOnly = false, busyTimeoutMs } = {}) {
  const dir = dataDir(env);
  const dbPath = file ?? join(dir, 'stats.sqlite');
  const busyMs = Number.isInteger(busyTimeoutMs) && busyTimeoutMs >= 0
    ? busyTimeoutMs
    : (readOnly ? 3000 : 0);

  if (readOnly && dbPath !== ':memory:') {
    if (!existsSync(dbPath)) return null;
    let db;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      db.exec(`PRAGMA busy_timeout = ${busyMs}`);
      // Verify the stats_daily table exists (handles empty/uninitialized files cleanly).
      const tbl = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'stats_daily'").get();
      if (!tbl) { db.close(); return null; }
    } catch {
      // Fallback for WAL recovery if the server stopped abruptly without checkpointing.
      try { db?.close(); } catch {}
      db = new DatabaseSync(dbPath);
      db.exec(`PRAGMA busy_timeout = ${busyMs}`);
      const tbl = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'stats_daily'").get();
      if (!tbl) { db.close(); return null; }
    }
    return buildStoreApi(db, dbPath, true);
  }

  if (dbPath !== ':memory:') {
    if (!file) ensureDataDir(dir);
    try { closeSync(openSync(dbPath, 'a', 0o600)); chmodSync(dbPath, 0o600); } catch {}
  }

  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA busy_timeout = ${busyMs}`);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = NORMAL');
  }

  const ver = Number(db.prepare('PRAGMA user_version').get().user_version);
  for (let v = ver; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }
  }

  if (dbPath !== ':memory:') {
    for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
      try { if (existsSync(f)) chmodSync(f, 0o600); } catch {}
    }
  }

  return buildStoreApi(db, dbPath, false);
}

function buildStoreApi(db, dbPath, readOnly) {
  const qGet = db.prepare('SELECT * FROM stats_daily WHERE day = ?');
  const qRecent = db.prepare('SELECT * FROM stats_daily ORDER BY day DESC LIMIT ?');
  const qSince = db.prepare('SELECT * FROM stats_daily WHERE day >= ? ORDER BY day ASC');
  const hasMeta = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'stats_meta'").get();
  const qMetaGet = hasMeta ? db.prepare('SELECT v FROM stats_meta WHERE k = ?') : null;
  const qMetaPut = !readOnly && hasMeta ? db.prepare('INSERT INTO stats_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v') : null;

  const qUpsert = readOnly ? null : db.prepare(`
    INSERT INTO stats_daily (
      day, distinct_players, distinct_visitors, distinct_students, distinct_unr,
      new_accounts_non_unr, new_accounts_unr, new_guest_saves, returning_players,
      peak_concurrent, peak_hour, play_ms,
      classes_started, classes_finished, quest_deeds,
      chat_messages, pm_messages, session_replaced,
      wb_minted, wb_spent, chests_opened, updated_at
    ) VALUES (
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?, ?
    )
    ON CONFLICT(day) DO UPDATE SET
      distinct_players = excluded.distinct_players,
      distinct_visitors = excluded.distinct_visitors,
      distinct_students = excluded.distinct_students,
      distinct_unr = excluded.distinct_unr,
      new_accounts_non_unr = excluded.new_accounts_non_unr,
      new_accounts_unr = excluded.new_accounts_unr,
      new_guest_saves = excluded.new_guest_saves,
      returning_players = excluded.returning_players,
      peak_concurrent = excluded.peak_concurrent,
      peak_hour = excluded.peak_hour,
      play_ms = excluded.play_ms,
      classes_started = excluded.classes_started,
      classes_finished = excluded.classes_finished,
      quest_deeds = excluded.quest_deeds,
      chat_messages = excluded.chat_messages,
      pm_messages = excluded.pm_messages,
      session_replaced = excluded.session_replaced,
      wb_minted = excluded.wb_minted,
      wb_spent = excluded.wb_spent,
      chests_opened = excluded.chests_opened,
      updated_at = excluded.updated_at
  `);
  const qPrune = readOnly ? null : db.prepare('DELETE FROM stats_daily WHERE day < ?');

  // Funnel tables (v2). A read-only reader of a v1 database never prepares a statement on a missing table: it checks
  // sqlite_master first and reads an empty funnel. Prepared lazily and cached.
  let funnelStmts = null;
  function funnelReady() {
    if (funnelStmts) return funnelStmts;
    for (const [tbl] of Object.values(FUNNEL_TABLES)) {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(tbl)) return null;
    }
    const st = {};
    for (const kind of FUNNEL_KINDS) {
      const [tbl, col] = FUNNEL_TABLES[kind];
      st[kind] = {
        since: db.prepare(`SELECT day, device, ${col} AS k, count FROM ${tbl} WHERE day >= ? ORDER BY day ASC`),
        // a positive delta: additive upsert; a negative one (a retraction): only an existing row moves, never below 0
        upsert: readOnly ? null : db.prepare(
          `INSERT INTO ${tbl} (day, device, ${col}, count, updated_at) VALUES (?, ?, ?, ?, ?) `
          + `ON CONFLICT(day, device, ${col}) DO UPDATE SET count = MAX(0, count + excluded.count), updated_at = excluded.updated_at`,
        ),
        retract: readOnly ? null : db.prepare(
          `UPDATE ${tbl} SET count = MAX(0, count + ?), updated_at = ? WHERE day = ? AND device = ? AND ${col} = ?`,
        ),
        prune: readOnly ? null : db.prepare(`DELETE FROM ${tbl} WHERE day < ?`),
      };
    }
    funnelStmts = st;
    return st;
  }
  // A write-open store has run every migration; resolve the statements now so a flush never prepares mid-transaction.
  if (!readOnly) funnelReady();

  function writeFunnel(funnel, t) {
    if (!funnel) return 0;
    const st = funnelReady();
    if (!st) return 0;
    let n = 0;
    for (const kind of FUNNEL_KINDS) {
      for (const r of funnel[kind] || []) {
        if (r.n > 0) st[kind].upsert.run(r.day, r.device, r.key, r.n, t);
        else st[kind].retract.run(r.n, t, r.day, r.device, r.key); // a missing row is 0 already
        n++;
      }
    }
    return n;
  }
  function pruneFunnel(cutoffDay) {
    const st = funnelReady();
    if (!st) return 0;
    let n = 0;
    for (const kind of FUNNEL_KINDS) n += Number(st[kind].prune.run(cutoffDay).changes || 0);
    return n;
  }

  return {
    db,
    path: dbPath,
    readOnly,
    getMeta(k) {
      if (!qMetaGet || typeof k !== 'string') return null;
      const r = qMetaGet.get(k);
      return r ? String(r.v) : null;
    },
    getDay(day) {
      if (!isDayKey(day)) return null;
      return normalizeDayRow(qGet.get(day));
    },
    upsertDay(row) {
      if (readOnly) throw new Error('stats store is read-only');
      const r = normalizeDayRow(row);
      if (!r) throw new Error(`stats store: invalid day key "${row?.day}"`);
      qUpsert.run(
        r.day, r.distinct_players, r.distinct_visitors, r.distinct_students, r.distinct_unr,
        r.new_accounts_non_unr, r.new_accounts_unr, r.new_guest_saves, r.returning_players,
        r.peak_concurrent, r.peak_hour, r.play_ms,
        r.classes_started, r.classes_finished, r.quest_deeds,
        r.chat_messages, r.pm_messages, r.session_replaced,
        r.wb_minted, r.wb_spent, r.chests_opened, r.updated_at,
      );
      return r;
    },
    /**
     * Atomically upsert multiple day rows, add funnel deltas, optionally prune expired days (stats_daily and every
     * stats_funnel_* table), and update meta in one BEGIN IMMEDIATE transaction.
     * funnel: {daily, exit, load, fail} lists of {day, device, key, n} additive deltas (n may be negative: a retraction;
     * a count never goes below 0). Deltas for days older than pruneCutoff are dropped.
     */
    flushBatch(rows, pruneCutoff = null, meta = null, funnel = null, nowMs = Date.now()) {
      if (readOnly) throw new Error('stats store is read-only');
      const validRows = (rows || []).map(normalizeDayRow).filter(Boolean);
      const doPrune = isDayKey(pruneCutoff);
      const metaEntries = meta && qMetaPut ? Object.entries(meta).filter(([k, v]) => typeof k === 'string' && v != null) : [];
      let funnelRows = null;
      let funnelCount = 0;
      if (funnel && typeof funnel === 'object') {
        funnelRows = {};
        for (const kind of FUNNEL_KINDS) {
          funnelRows[kind] = cleanFunnelDeltas(funnel[kind]).filter((r) => !doPrune || r.day >= pruneCutoff);
          funnelCount += funnelRows[kind].length;
        }
      }
      if (!validRows.length && !doPrune && !metaEntries.length && !funnelCount) return 0;
      const ts = Number.isFinite(nowMs) ? Math.floor(nowMs) : Date.now();
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const r of validRows) {
          qUpsert.run(
            r.day, r.distinct_players, r.distinct_visitors, r.distinct_students, r.distinct_unr,
            r.new_accounts_non_unr, r.new_accounts_unr, r.new_guest_saves, r.returning_players,
            r.peak_concurrent, r.peak_hour, r.play_ms,
            r.classes_started, r.classes_finished, r.quest_deeds,
            r.chat_messages, r.pm_messages, r.session_replaced,
            r.wb_minted, r.wb_spent, r.chests_opened, r.updated_at,
          );
        }
        if (funnelCount) writeFunnel(funnelRows, ts);
        if (doPrune) { qPrune.run(pruneCutoff); pruneFunnel(pruneCutoff); }
        for (const [k, v] of metaEntries) qMetaPut.run(k, String(v));
        db.exec('COMMIT');
        return validRows.length;
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch {}
        throw e;
      }
    },
    /** Return up to `limit` most recent days in chronological (ascending) order. */
    listRecent(limit = 30) {
      const n = Math.max(1, Math.min(KEEP_DAYS_DEFAULT, Math.floor(Number(limit) || 30)));
      return qRecent.all(n).map(normalizeDayRow).filter(Boolean).reverse();
    },
    /** Return all rows on or after `minDay` in chronological (ascending) order. */
    listSince(minDay) {
      if (!isDayKey(minDay)) return [];
      return qSince.all(minDay).map(normalizeDayRow).filter(Boolean);
    },
    /** Delete rows strictly older than `cutoffDay` (stats_daily and every funnel table, one transaction). Returns the number deleted. */
    pruneBefore(cutoffDay) {
      if (readOnly) throw new Error('stats store is read-only');
      if (!isDayKey(cutoffDay)) return 0;
      db.exec('BEGIN IMMEDIATE');
      try {
        const n = Number(qPrune.run(cutoffDay).changes || 0) + pruneFunnel(cutoffDay);
        db.exec('COMMIT');
        return n;
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch {}
        throw e;
      }
    },
    /** Whether this database has the funnel tables (v2). A v1 database opened read-only has none. */
    hasFunnel() {
      return !!funnelReady();
    },
    /**
     * Funnel rows on or after `minDay`, optionally for one device: {daily, exit, load, fail}, each a list of
     * {day, device, key, count}. A database without the funnel tables reads as empty.
     */
    readFunnelWindow({ minDay, device = null } = {}) {
      const out = emptyFunnelWindow();
      if (!isDayKey(minDay)) return out;
      const st = funnelReady();
      if (!st) return out;
      for (const kind of FUNNEL_KINDS) {
        for (const r of st[kind].since.all(minDay)) {
          if (device && r.device !== device) continue;
          const count = nonNegInt(r.count);
          if (!isDayKey(r.day) || !FUNNEL_DEVICE_SET.has(r.device) || typeof r.k !== 'string') continue;
          out[kind].push({ day: r.day, device: r.device, key: r.k, count });
        }
      }
      return out;
    },
    close() {
      try { db.close(); } catch {}
    },
  };
}
