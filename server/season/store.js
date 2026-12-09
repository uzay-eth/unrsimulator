// Santa's gifts on disk (docs/designs/santa-sleigh.md section 7): DATA_DIR/season.sqlite (node:sqlite), one row per
// account and Reno day. A row is on the ground (caught_at null), held (caught, not opened) or opened.
//
// One schema, never in a release before, so there is no upgrade path: a file is used only when it is empty (then the
// schema is created) or holds exactly this schema with its marker. Anything else throws SeasonSchemaError before a
// single write; the caller logs it and the feature stays off until an operator removes the file.
//
// Lifetimes (sweep(), and every read: a read never returns a row whose lifetime has ended):
//   on the ground  until its Reno day ends
//   held           until SEASON_OPEN_END_MS
//   opened         until SEASON_PURGE_MS
//   any row of an account that is no longer live: gone at the next sweep
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, closeSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir, ensureDataDir } from '../chat/store.js';
import { DROP_POINTS, SEASON_OPEN_END_MS, SEASON_PURGE_MS, outcomeById, seasonDayKey } from '../../shared/season.js';

export const SEASON_SCHEMA_ID = 'season-santa-1';

const DDL = `
  CREATE TABLE season_meta (k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID;
  CREATE TABLE santa_gift (
    pid        TEXT    NOT NULL,
    day        TEXT    NOT NULL,
    point      INTEGER NOT NULL,
    dropped_at INTEGER NOT NULL,
    caught_at  INTEGER,
    outcome    TEXT,
    opened_at  INTEGER,
    PRIMARY KEY (pid, day),
    CHECK (opened_at IS NULL OR (caught_at IS NOT NULL AND outcome IS NOT NULL))
  ) WITHOUT ROWID;
`;

/** Thrown by openSeasonStore when the file holds something that is not this schema. Nothing was written. */
export class SeasonSchemaError extends Error {
  constructor(found) {
    super(`season store: found ${found}, expected ${SEASON_SCHEMA_ID}; Santa stays off`);
    this.name = 'SeasonSchemaError';
    this.found = found;
  }
}

const objectsOf = (db) => db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all()
  .map((r) => `${r.type}:${r.name}:${String(r.sql || '').replace(/\s+/g, ' ').trim()}`);

let expectedObjects = null;
function expected() {
  if (!expectedObjects) {
    const mem = new DatabaseSync(':memory:');
    try { mem.exec(DDL); expectedObjects = objectsOf(mem); } finally { mem.close(); }
  }
  return expectedObjects;
}

const isPid = (v) => typeof v === 'string' && v.length > 0 && v.length <= 128;
const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isTime = (v) => Number.isSafeInteger(v) && v > 0;

/**
 * openSeasonStore({ env, file, now }) -> the store. `file` (tests) may be ':memory:' or a path; otherwise
 * DATA_DIR/season.sqlite. `now` is only the default clock of sweep() and close(); every other call takes its time.
 */
export function openSeasonStore({ env = process.env, file, now = Date.now } = {}) {
  const dir = dataDir(env);
  const dbPath = file ?? join(dir, 'season.sqlite');
  if (dbPath !== ':memory:') {
    if (!file) ensureDataDir(dir);
    try { closeSync(openSync(dbPath, 'a', 0o600)); chmodSync(dbPath, 0o600); } catch { /* the open below reports it */ }
  }
  const db = new DatabaseSync(dbPath);
  let open = true;
  try {
    db.exec('PRAGMA busy_timeout = 3000');
    // The schema is read before anything is written (WAL mode included): a refused file is left byte for byte.
    const found = objectsOf(db);
    if (found.length === 0) {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec(DDL);
        db.prepare("INSERT INTO season_meta (k, v) VALUES ('schema_id', ?)").run(SEASON_SCHEMA_ID);
        db.exec('COMMIT');
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch { /* keep the first error */ }
        throw e;
      }
    } else {
      const want = expected();
      const same = found.length === want.length && found.every((s, i) => s === want[i]);
      if (!same) throw new SeasonSchemaError('other tables or another table layout');
      const id = db.prepare("SELECT v FROM season_meta WHERE k = 'schema_id'").get();
      if (id?.v !== SEASON_SCHEMA_ID) throw new SeasonSchemaError(`schema_id ${id ? JSON.stringify(id.v) : 'missing'}`);
    }
    if (dbPath !== ':memory:') {
      db.exec('PRAGMA journal_mode = WAL');
      db.exec('PRAGMA synchronous = NORMAL');
    }
  } catch (e) {
    try { db.close(); } catch { /* keep the first error */ }
    throw e;
  }

  const q = {
    row: db.prepare('SELECT pid, day, point, dropped_at, caught_at, outcome, opened_at FROM santa_gift WHERE pid = ? AND day = ?'),
    drop: db.prepare('INSERT OR IGNORE INTO santa_gift (pid, day, point, dropped_at) VALUES (?, ?, ?, ?)'),
    catch: db.prepare('UPDATE santa_gift SET caught_at = ? WHERE pid = ? AND day = ? AND caught_at IS NULL'),
    heldCount: db.prepare('SELECT COUNT(*) AS n FROM santa_gift WHERE pid = ? AND caught_at IS NOT NULL AND opened_at IS NULL'),
    heldList: db.prepare('SELECT day, outcome FROM santa_gift WHERE pid = ? AND caught_at IS NOT NULL AND opened_at IS NULL ORDER BY day'),
    bells: db.prepare("SELECT COUNT(*) AS n FROM santa_gift WHERE pid = ? AND opened_at IS NOT NULL AND outcome = 'bell'"),
    last: db.prepare('SELECT day, outcome FROM santa_gift WHERE pid = ? AND opened_at IS NOT NULL ORDER BY opened_at DESC, day DESC LIMIT 1'),
    fix: db.prepare(`UPDATE santa_gift SET outcome = ? WHERE pid = ? AND day = ? AND outcome IS NULL
      AND caught_at IS NOT NULL AND opened_at IS NULL`),
    opened: db.prepare(`UPDATE santa_gift SET opened_at = ? WHERE pid = ? AND day = ? AND opened_at IS NULL
      AND caught_at IS NOT NULL AND outcome IS NOT NULL`),
    delGround: db.prepare('DELETE FROM santa_gift WHERE caught_at IS NULL AND day < ?'),
    delHeld: db.prepare('DELETE FROM santa_gift WHERE caught_at IS NOT NULL AND opened_at IS NULL'),
    delAll: db.prepare('DELETE FROM santa_gift'),
    pids: db.prepare('SELECT DISTINCT pid FROM santa_gift'),
    delPid: db.prepare('DELETE FROM santa_gift WHERE pid = ?'),
    count: db.prepare('SELECT COUNT(*) AS n FROM santa_gift'),
  };

  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    let r;
    try { r = fn(); db.exec('COMMIT'); } catch (e) { try { db.exec('ROLLBACK'); } catch { /* keep the first error */ } throw e; }
    return r;
  }

  const purged = (t) => !isTime(t) || t >= SEASON_PURGE_MS;       // an unreadable time reads as "nothing is kept"
  const openOver = (t) => !isTime(t) || t >= SEASON_OPEN_END_MS;

  /** The account's row of the Reno day of `t`, or null. A row of another day is never returned here. */
  function today(pid, t) {
    if (!open || !isPid(pid) || purged(t)) return null;
    return q.row.get(pid, seasonDayKey(t)) || null;
  }

  /** Gifts caught and not opened that can still be opened at `t`. */
  function held(pid, t) {
    if (!open || !isPid(pid) || openOver(t)) return 0;
    return Number(q.heldCount.get(pid).n);
  }

  function bells(pid, t) {
    if (!open || !isPid(pid) || purged(t)) return 0;
    return Number(q.bells.get(pid).n);
  }

  /** What the client is told about an account at `t` (season_state without `who`). */
  function stateOf(pid, t) {
    const day = seasonDayKey(t);
    const out = { day, box: null, held: 0, bells: 0, last: null };
    if (!open || !isPid(pid) || purged(t)) return out;
    const row = q.row.get(pid, day);
    if (row && row.caught_at == null) out.box = { point: Number(row.point), at: Number(row.dropped_at) };
    out.held = held(pid, t);
    out.bells = bells(pid, t);
    const l = q.last.get(pid);
    if (l && outcomeById(l.outcome)) out.last = { day: l.day, id: l.outcome };
    return out;
  }

  /** A gift leaves the sleigh: the row of (pid, day of `t`). -> true when this call wrote it (once per account and day) */
  function drop(pid, point, t) {
    if (!open || !isPid(pid) || !isTime(t) || purged(t)) return false;
    if (!Number.isInteger(point) || point < 0 || point >= DROP_POINTS.length) return false;
    return Number(q.drop.run(pid, seasonDayKey(t), point, t).changes) === 1;
  }

  /** The account takes today's box. -> true when this call caught it */
  function catchBox(pid, t) {
    if (!open || !isPid(pid) || !isTime(t) || purged(t)) return false;
    return Number(q.catch.run(t, pid, seasonDayKey(t)).changes) === 1;
  }

  /**
   * The held gifts that can still be opened at `t`, oldest first: [{ day, outcome: id | null }]. At most one per day
   * of the season, so the list is short and is never cut.
   */
  function heldList(pid, t) {
    if (!open || !isPid(pid) || openOver(t)) return [];
    return q.heldList.all(pid).map((r) => ({ day: r.day, outcome: r.outcome ?? null }));
  }

  /**
   * Write the gift's contents, once. -> the outcome id the row has afterwards (this call's, or the one already there),
   * or null when the row is not a held gift.
   */
  function fixOutcome(pid, day, outcomeId) {
    if (!open || !isPid(pid) || !isDay(day) || !outcomeById(outcomeId)) return null;
    return tx(() => {
      q.fix.run(outcomeId, pid, day);
      const r = q.row.get(pid, day);
      return r && r.caught_at != null && r.opened_at == null && outcomeById(r.outcome) ? r.outcome : null;
    });
  }

  /** The gift is opened (its contents are fixed and, for Wolf Bucks, paid). -> true when this call marked it */
  function markOpened(pid, day, t) {
    if (!open || !isPid(pid) || !isDay(day) || !isTime(t)) return false;
    return Number(q.opened.run(t, pid, day).changes) === 1;
  }

  /**
   * Delete everything whose lifetime has ended at `t`. `accountLive(pid)` -> true | false says whether an account
   * still exists; when it is absent or throws, no row is deleted on that ground in this sweep (`accountsError`).
   * -> { ground, held, all, accounts, accountsError }
   */
  function sweep(t = now(), { accountLive = null } = {}) {
    const out = { ground: 0, held: 0, all: 0, accounts: 0, accountsError: null };
    if (!open) return out;
    if (!isTime(t)) return out; // an unreadable clock deletes nothing (reads already return nothing)
    tx(() => {
      if (t >= SEASON_PURGE_MS) { out.all = Number(q.delAll.run().changes); return; }
      out.ground = Number(q.delGround.run(seasonDayKey(t)).changes);
      if (t >= SEASON_OPEN_END_MS) out.held = Number(q.delHeld.run().changes);
    });
    if (out.all || t >= SEASON_PURGE_MS) return out;
    if (typeof accountLive !== 'function') { out.accountsError = 'no account store'; return out; }
    // Every answer is collected first: one that throws deletes nothing in this sweep.
    const gone = [];
    try {
      for (const r of q.pids.all()) if (accountLive(r.pid) === false) gone.push(r.pid);
    } catch (e) {
      out.accountsError = String(e?.message || e).slice(0, 160);
      return out;
    }
    if (gone.length) tx(() => { for (const pid of gone) out.accounts += Number(q.delPid.run(pid).changes); });
    return out;
  }

  return {
    today, held, bells, stateOf, drop, catchBox, heldList, fixOutcome, markOpened, sweep,
    /** Rows on disk (tests and the start-up log line). */
    count: () => (open ? Number(q.count.get().n) : 0),
    get isOpen() { return open; },
    /** One last sweep, then the file is closed. Calls after it read nothing and write nothing. */
    close(opts) {
      if (!open) return;
      try { sweep(now(), opts); } catch { /* the close still happens */ }
      open = false;
      try { db.close(); } catch { /* already closed */ }
    },
  };
}
