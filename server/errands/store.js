// Professor errand rows (docs/designs/professor-errands.md, section 4.3): the errands a holder carries now
// (errand_active) and the ones handed in (errand_done, which also counts the paid hand-ins of a Reno day). They live in
// the database that holds the wallet (YEAR's year.sqlite, through YEAR's own handle and tx()), so an accept, its parcel
// and a hand-in's reward commit in one transaction.
//
// The feature was never released before this schema, so there is one schema and no upgrade chain: anything else found
// under an errand_* name is refused at open (nothing written) and the module stays closed until an operator drops it.
import {
  ERRAND_MAX_ACTIVE, ERRAND_PAID_WB_PER_DAY, ERRAND_RETENTION_DAYS, ERRAND_WB_PER_ERRAND,
} from '../../shared/prof-errands.js';

export const ERRAND_SCHEMA_ID = 'errand-1';
const DAY_MS = 86_400_000;
const MAX_MERGE_CHAIN = 32;

const DDL = [
  'CREATE TABLE errand_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID',
  `CREATE TABLE errand_active (
  holder INTEGER NOT NULL,
  prof_id TEXT NOT NULL,
  day TEXT NOT NULL,
  slot INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 2),
  errand_id TEXT NOT NULL,
  accepted_at INTEGER NOT NULL,
  arrived_at INTEGER,
  item_kind TEXT,
  PRIMARY KEY (holder, prof_id)) WITHOUT ROWID`,
  `CREATE TABLE errand_done (
  holder INTEGER NOT NULL,
  day TEXT NOT NULL,
  prof_id TEXT NOT NULL,
  slot INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 2),
  completed_at INTEGER NOT NULL,
  paid_day TEXT NOT NULL,
  silver INTEGER NOT NULL DEFAULT 0 CHECK (silver >= 0 AND silver <= ${ERRAND_WB_PER_ERRAND}),
  xp INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0 AND xp <= 100),
  book_kind TEXT,
  PRIMARY KEY (holder, day, prof_id, slot)) WITHOUT ROWID`,
];
const nameOf = (sql) => sql.match(/^CREATE TABLE (\w+)/)[1];
const EXPECTED = new Map(DDL.map((sql) => [nameOf(sql), sql]));

export class ErrandSchemaError extends Error {}

const isHolder = (n) => Number.isSafeInteger(n) && n > 0;
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isSlot = (n) => Number.isInteger(n) && n >= 0 && n <= 2;
const isTime = (t) => Number.isSafeInteger(t) && t >= 0;

function activeOut(r) {
  return {
    holder: Number(r.holder),
    prof_id: r.prof_id,
    day: r.day,
    slot: Number(r.slot),
    errand_id: r.errand_id,
    accepted_at: Number(r.accepted_at),
    arrived_at: r.arrived_at == null ? null : Number(r.arrived_at),
    item_kind: r.item_kind ?? null,
  };
}

function doneOut(r) {
  return {
    holder: Number(r.holder),
    day: r.day,
    prof_id: r.prof_id,
    slot: Number(r.slot),
    completed_at: Number(r.completed_at),
    paid_day: r.paid_day,
    silver: Number(r.silver),
    xp: Number(r.xp),
    book_kind: r.book_kind ?? null,
  };
}

/** What is stored under errand_* names: 'none' | 'ok' | 'other' (with what was found, for the one log line). */
export function errandSchemaStatus(db) {
  const rows = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name LIKE 'errand\\_%' ESCAPE '\\' OR tbl_name LIKE 'errand\\_%' ESCAPE '\\'").all();
  if (!rows.length) return { state: 'none' };
  // WITHOUT ROWID tables keep their primary key in the table itself: a released database has exactly the three tables
  const names = rows.map((r) => `${r.type}:${r.name}`).sort();
  const want = [...EXPECTED.keys()].map((n) => `table:${n}`).sort();
  if (names.join() !== want.join()) return { state: 'other', found: names.join(' ') };
  for (const r of rows) if (r.sql !== EXPECTED.get(r.name)) return { state: 'other', found: `${r.name} differs` };
  let id = null;
  try { id = db.prepare("SELECT v FROM errand_meta WHERE k = 'schema_id'").get()?.v ?? null; } catch { id = null; }
  return id === ERRAND_SCHEMA_ID ? { state: 'ok' } : { state: 'other', found: `schema_id ${id}` };
}

/**
 * Open (and on a database without it, create) the errand schema. Throws ErrandSchemaError, with nothing written, when
 * something else is stored under errand_* names.
 */
export function openErrandStore({ yearStore, now = Date.now } = {}) {
  const db = yearStore?.db;
  const tx = yearStore?.tx;
  if (!db || typeof tx !== 'function') throw new Error('errand store: the year store is not there');

  const st = errandSchemaStatus(db);
  if (st.state === 'other') throw new ErrandSchemaError(`errand schema refused: ${st.found}`);
  if (st.state === 'none') {
    tx(() => {
      for (const sql of DDL) db.exec(sql);
      db.prepare("INSERT INTO errand_meta (k, v) VALUES ('schema_id', ?)").run(ERRAND_SCHEMA_ID);
    });
  }

  const q = {
    active: db.prepare('SELECT * FROM errand_active WHERE holder = ? ORDER BY accepted_at, prof_id'),
    activeOne: db.prepare('SELECT * FROM errand_active WHERE holder = ? AND prof_id = ?'),
    activeCount: db.prepare('SELECT COUNT(*) AS n FROM errand_active WHERE holder = ?'),
    activeItem: db.prepare('SELECT 1 AS ok FROM errand_active WHERE holder = ? AND item_kind = ? LIMIT 1'),
    activeIns: db.prepare(`INSERT INTO errand_active (holder, prof_id, day, slot, errand_id, accepted_at, arrived_at, item_kind)
      VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`),
    activeDel: db.prepare('DELETE FROM errand_active WHERE holder = ? AND prof_id = ?'),
    arrive: db.prepare('UPDATE errand_active SET arrived_at = ? WHERE holder = ? AND prof_id = ? AND arrived_at IS NULL'),
    doneOn: db.prepare('SELECT * FROM errand_done WHERE holder = ? AND day = ? ORDER BY prof_id, slot'),
    doneOne: db.prepare('SELECT 1 AS ok FROM errand_done WHERE holder = ? AND day = ? AND prof_id = ? AND slot = ?'),
    paidOn: db.prepare('SELECT COUNT(*) AS n FROM errand_done WHERE holder = ? AND paid_day = ? AND silver > 0'),
    doneIns: db.prepare(`INSERT INTO errand_done (holder, day, prof_id, slot, completed_at, paid_day, silver, xp, book_kind)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    doneOfHolder: db.prepare('SELECT * FROM errand_done WHERE holder = ? ORDER BY completed_at, day, prof_id, slot'),
    doneCopy: db.prepare(`INSERT OR IGNORE INTO errand_done (holder, day, prof_id, slot, completed_at, paid_day, silver, xp, book_kind)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    doneDelHolder: db.prepare('DELETE FROM errand_done WHERE holder = ?'),
    activeDelHolder: db.prepare('DELETE FROM errand_active WHERE holder = ?'),
    holderRow: db.prepare('SELECT id, merged_into FROM holders WHERE id = ?'),
    mergedHolders: db.prepare(`SELECT DISTINCT x.holder AS holder FROM (SELECT holder FROM errand_done UNION SELECT holder FROM errand_active) x
      JOIN holders h ON h.id = x.holder WHERE h.merged_into IS NOT NULL ORDER BY x.holder`),
    anyHolder: db.prepare('SELECT 1 AS x FROM holders LIMIT 1'),
    sweepActive: db.prepare('DELETE FROM errand_active WHERE holder NOT IN (SELECT id FROM holders)'),
    sweepDone: db.prepare('DELETE FROM errand_done WHERE holder NOT IN (SELECT id FROM holders)'),
    pruneDone: db.prepare('DELETE FROM errand_done WHERE completed_at < ?'),
  };

  const requireTx = (name) => { if (!db.isTransaction) throw new Error(`errand.${name} must run inside a transaction`); };

  /**
   * Copy a guest's handed-in rows to `accountId` (INSERT OR IGNORE, oldest first, paid_day kept) and drop its rows. A
   * paid row keeps its silver only while the account's paid rows of that paid_day stay within ERRAND_PAID_WB_PER_DAY;
   * past it the row lands with silver 0, so the offer stays done and the day's paid cap (and its invariant) holds.
   */
  function moveRows(guestId, accountId) {
    let moved = 0;
    if (isHolder(accountId) && accountId !== guestId) {
      const paid = new Map();
      for (const r of q.doneOfHolder.all(guestId)) {
        const silver = Number(r.silver);
        if (!paid.has(r.paid_day)) paid.set(r.paid_day, Number(q.paidOn.get(accountId, r.paid_day).n));
        const n = paid.get(r.paid_day);
        const keep = silver > 0 && n < ERRAND_PAID_WB_PER_DAY ? silver : 0;
        const c = Number(q.doneCopy.run(accountId, r.day, r.prof_id, r.slot, r.completed_at, r.paid_day, keep, r.xp, r.book_kind ?? null).changes);
        moved += c;
        if (c === 1 && keep > 0) paid.set(r.paid_day, n + 1);
      }
    }
    const dropped = Number(q.doneDelHolder.run(guestId).changes) + Number(q.activeDelHolder.run(guestId).changes);
    return { moved, dropped };
  }

  /** Where a merged guest's rows end: the end of its merged_into chain (null when the chain leads nowhere). */
  function finalTarget(holderId) {
    let id = holderId;
    const seen = new Set([id]);
    for (let i = 0; i < MAX_MERGE_CHAIN; i++) {
      const row = q.holderRow.get(id);
      if (!row) return null;
      if (row.merged_into == null) return id === holderId ? null : id;
      id = Number(row.merged_into);
      if (seen.has(id)) return null;
      seen.add(id);
    }
    return null;
  }

  return {
    schemaId: ERRAND_SCHEMA_ID,
    db,

    schemaStatus: () => errandSchemaStatus(db),

    /** Every active errand of the holder, oldest first. */
    activeFor(holderId) {
      return isHolder(holderId) ? q.active.all(holderId).map(activeOut) : [];
    },
    /** The holder's active errand from this giving professor, or null. */
    activeForProf(holderId, profId) {
      if (!isHolder(holderId) || typeof profId !== 'string') return null;
      const r = q.activeOne.get(holderId, profId);
      return r ? activeOut(r) : null;
    },
    activeCount(holderId) {
      return isHolder(holderId) ? Number(q.activeCount.get(holderId).n) : 0;
    },
    /** Errands of the holder handed in for this offer day (by the day the errand was offered and accepted). */
    doneOn(holderId, day) {
      return isHolder(holderId) && isDay(day) ? q.doneOn.all(holderId, day).map(doneOut) : [];
    },
    isDone(holderId, day, profId, slot) {
      if (!isHolder(holderId) || !isDay(day) || typeof profId !== 'string' || !isSlot(slot)) return false;
      return !!q.doneOne.get(holderId, day, profId, slot);
    },
    /** Hand-ins of the holder on this Reno day that paid Wolf Bucks. */
    paidCountOn(holderId, paidDay) {
      return isHolder(holderId) && isDay(paidDay) ? Number(q.paidOn.get(holderId, paidDay).n) : 0;
    },
    /** True while an active errand of the holder needs a parcel of this kind (ECON's destroy refuses it then). */
    hasActiveItem(holderId, itemKind) {
      if (!isHolder(holderId) || typeof itemKind !== 'string' || !itemKind) return false;
      return !!q.activeItem.get(holderId, itemKind);
    },

    /** Inside the caller's transaction. row: { holder, prof_id, day, slot, errand_id, accepted_at, item_kind } */
    insertActiveInTx(row) {
      requireTx('insertActiveInTx');
      const { holder, prof_id: profId, day, slot, errand_id: errandId, accepted_at: at, item_kind: itemKind = null } = row || {};
      if (!isHolder(holder) || typeof profId !== 'string' || !isDay(day) || !isSlot(slot) || typeof errandId !== 'string'
        || !isTime(at) || (itemKind != null && typeof itemKind !== 'string')) throw new Error('errand.insertActiveInTx: bad arguments');
      q.activeIns.run(holder, profId, day, slot, errandId, at, itemKind ?? null);
    },
    /** Inside the caller's transaction. -> true when a row went */
    deleteActiveInTx(holderId, profId) {
      requireTx('deleteActiveInTx');
      return Number(q.activeDel.run(holderId, profId).changes) === 1;
    },
    /** The arrival at the destination: writes arrived_at once (only while it is NULL). Its own statement. -> changed */
    markArrived(holderId, profId, nowMs) {
      if (!isHolder(holderId) || typeof profId !== 'string' || !isTime(nowMs)) return false;
      return Number(q.arrive.run(nowMs, holderId, profId).changes) === 1;
    },
    /** Inside the caller's transaction. row: { holder, day, prof_id, slot, completed_at, paid_day, silver, xp, book_kind } */
    insertDoneInTx(row) {
      requireTx('insertDoneInTx');
      const {
        holder, day, prof_id: profId, slot, completed_at: at, paid_day: paidDay, silver = 0, xp = 0, book_kind: bookKind = null,
      } = row || {};
      if (!isHolder(holder) || !isDay(day) || typeof profId !== 'string' || !isSlot(slot) || !isTime(at) || !isDay(paidDay)
        || !Number.isInteger(silver) || !Number.isInteger(xp)) throw new Error('errand.insertDoneInTx: bad arguments');
      q.doneIns.run(holder, day, profId, slot, at, paidDay, silver, xp, bookKind ?? null);
    },

    /**
     * A guest merging into an account, inside the merge's transaction: its handed-in rows go to the account (INSERT OR
     * IGNORE, paid_day kept, silver kept up to the day's paid cap, so the cap counts them; see moveRows), its active
     * rows go (ECON drops the
     * parcels in the same transaction).
     */
    mergeInTx(guestId, accountId) {
      requireTx('mergeInTx');
      if (!isHolder(guestId)) return { moved: 0, dropped: 0 };
      return moveRows(guestId, accountId);
    },

    /** A holder forgotten (ECON's forget, inside YEAR's forget transaction): its active and handed-in rows go. -> rows deleted */
    forgetInTx(holderId) {
      requireTx('forgetInTx');
      if (!isHolder(holderId)) return 0;
      return Number(q.activeDelHolder.run(holderId).changes) + Number(q.doneDelHolder.run(holderId).changes);
    },

    /**
     * Rows still held by guests that merged while this module was off (holders.merged_into set): moved to the end of the
     * merge chain and dropped, in one transaction. -> { guests, moved, dropped }
     */
    settleMergedGuests() {
      return tx(() => {
        const out = { guests: 0, moved: 0, dropped: 0 };
        for (const r of q.mergedHolders.all()) {
          const guest = Number(r.holder);
          const m = moveRows(guest, finalTarget(guest));
          out.guests++; out.moved += m.moved; out.dropped += m.dropped;
        }
        return out;
      });
    },

    /**
     * Rows of holders that no longer exist (a deleted account) go, never on a database with no holder at all (an empty
     * holders table must not read as "everyone was deleted"); handed-in rows older than ERRAND_RETENTION_DAYS go.
     * -> rows deleted
     */
    sweep(nowMs = now()) {
      return tx(() => {
        let n = 0;
        if (q.anyHolder.get()) n += Number(q.sweepActive.run().changes) + Number(q.sweepDone.run().changes);
        if (isTime(nowMs)) n += Number(q.pruneDone.run(nowMs - ERRAND_RETENTION_DAYS * DAY_MS).changes);
        return n;
      });
    },

    /** The module's own invariants (section 4.4). -> [] when clean, else one string per problem */
    checkErrandInvariants() {
      const problems = [];
      let missing = [];
      try {
        missing = db.prepare(`SELECT a.holder, a.prof_id, a.item_kind FROM errand_active a WHERE a.item_kind IS NOT NULL
          AND (SELECT COALESCE(SUM(i.qty), 0) FROM econ_items i WHERE i.holder = a.holder AND i.kind = a.item_kind) < 1`).all();
      } catch (err) {
        problems.push(`errand_items_unreadable: ${String(err?.message || err)}`);
      }
      for (const r of missing) problems.push(`errand_item_missing holder=${Number(r.holder)} prof=${r.prof_id} kind=${r.item_kind}`);
      for (const r of db.prepare('SELECT holder, paid_day, COUNT(*) AS n FROM errand_done WHERE silver > 0 GROUP BY holder, paid_day HAVING n > ?').all(ERRAND_PAID_WB_PER_DAY)) {
        problems.push(`errand_paid_cap holder=${Number(r.holder)} paid_day=${r.paid_day} rows=${Number(r.n)}`);
      }
      for (const r of db.prepare('SELECT holder, COUNT(*) AS n FROM errand_active GROUP BY holder HAVING n > ?').all(ERRAND_MAX_ACTIVE)) {
        problems.push(`errand_max_active holder=${Number(r.holder)} rows=${Number(r.n)}`);
      }
      return problems;
    },
  };
}
