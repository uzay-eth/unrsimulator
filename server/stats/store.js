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
];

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
    /** Atomically upsert multiple day rows, optionally prune expired days, and update meta in one BEGIN IMMEDIATE transaction. */
    flushBatch(rows, pruneCutoff = null, meta = null) {
      if (readOnly) throw new Error('stats store is read-only');
      const validRows = (rows || []).map(normalizeDayRow).filter(Boolean);
      const doPrune = isDayKey(pruneCutoff);
      const metaEntries = meta && qMetaPut ? Object.entries(meta).filter(([k, v]) => typeof k === 'string' && v != null) : [];
      if (!validRows.length && !doPrune && !metaEntries.length) return 0;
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
        if (doPrune) qPrune.run(pruneCutoff);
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
    /** Delete rows strictly older than `cutoffDay`. Returns number of deleted rows. */
    pruneBefore(cutoffDay) {
      if (readOnly) throw new Error('stats store is read-only');
      if (!isDayKey(cutoffDay)) return 0;
      return Number(qPrune.run(cutoffDay).changes || 0);
    },
    close() {
      try { db.close(); } catch {}
    },
  };
}
