// The Broom Master's rows (docs/designs/broom-master.md, section 4): which woods an account owns, each broom's level and
// misses in a row, and which one it rides. They live in the database that holds the wallet (YEAR's year.sqlite, through
// YEAR's own handle and tx()), so a charge, its roll and the new level commit in one transaction.
//
// The feature was never released before this schema, so there is one schema and no upgrade chain: anything else found
// under a broom_* name is refused at open (nothing written) and the module stays closed until an operator drops it.
import { MAX_LEVEL, MAX_FAILS, STARTER_WOOD, isFails, isLevel, woodById } from '../../shared/broom.js';

export const BROOM_SCHEMA_ID = 'broom-1';

const DDL = [
  'CREATE TABLE broom_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID',
  `CREATE TABLE broom_owned (
  holder INTEGER NOT NULL,
  wood TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 0 CHECK (level BETWEEN 0 AND ${MAX_LEVEL}),
  fails INTEGER NOT NULL DEFAULT 0 CHECK (fails BETWEEN 0 AND ${MAX_FAILS}),
  at INTEGER NOT NULL,
  PRIMARY KEY (holder, wood)) WITHOUT ROWID`,
  'CREATE TABLE broom_equipped (holder INTEGER PRIMARY KEY, wood TEXT NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID',
];
const nameOf = (sql) => sql.match(/^CREATE TABLE (\w+)/)[1];
const EXPECTED = new Map(DDL.map((sql) => [nameOf(sql), sql]));

export class BroomSchemaError extends Error {}

const isHolder = (n) => Number.isSafeInteger(n) && n > 0;

/** What is stored under broom_* names: 'none' | 'ok' | 'other' (with what was found, for the one log line). */
export function broomSchemaStatus(db) {
  const rows = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name LIKE 'broom\\_%' ESCAPE '\\' OR tbl_name LIKE 'broom\\_%' ESCAPE '\\'").all();
  if (!rows.length) return { state: 'none' };
  // WITHOUT ROWID tables keep their primary key in the table itself: a released database has exactly the three tables
  const names = rows.map((r) => `${r.type}:${r.name}`).sort();
  const want = [...EXPECTED.keys()].map((n) => `table:${n}`).sort();
  if (names.join() !== want.join()) return { state: 'other', found: names.join(' ') };
  for (const r of rows) if (r.sql !== EXPECTED.get(r.name)) return { state: 'other', found: `${r.name} differs` };
  let id = null;
  try { id = db.prepare("SELECT v FROM broom_meta WHERE k = 'schema_id'").get()?.v ?? null; } catch { id = null; }
  return id === BROOM_SCHEMA_ID ? { state: 'ok' } : { state: 'other', found: `schema_id ${id}` };
}

/**
 * Open (and on a database without it, create) the broom schema. Throws BroomSchemaError, with nothing written, when
 * something else is stored under broom_* names.
 */
export function openBroomStore({ yearStore, now = Date.now } = {}) {
  const db = yearStore?.db;
  const tx = yearStore?.tx;
  if (!db || typeof tx !== 'function') throw new Error('broom store: the year store is not there');

  const st = broomSchemaStatus(db);
  if (st.state === 'other') throw new BroomSchemaError(`broom schema refused: ${st.found}`);
  if (st.state === 'none') {
    tx(() => {
      for (const sql of DDL) db.exec(sql);
      db.prepare("INSERT INTO broom_meta (k, v) VALUES ('schema_id', ?)").run(BROOM_SCHEMA_ID);
    });
  }

  const q = {
    owned: db.prepare('SELECT wood, level, fails FROM broom_owned WHERE holder = ? ORDER BY wood'),
    one: db.prepare('SELECT level, fails FROM broom_owned WHERE holder = ? AND wood = ?'),
    put: db.prepare(`INSERT INTO broom_owned (holder, wood, level, fails, at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(holder, wood) DO UPDATE SET level = excluded.level, fails = excluded.fails, at = excluded.at`),
    add: db.prepare('INSERT INTO broom_owned (holder, wood, level, fails, at) VALUES (?, ?, 0, 0, ?) ON CONFLICT(holder, wood) DO NOTHING'),
    eq: db.prepare('SELECT wood FROM broom_equipped WHERE holder = ?'),
    eqPut: db.prepare(`INSERT INTO broom_equipped (holder, wood, at) VALUES (?, ?, ?)
      ON CONFLICT(holder) DO UPDATE SET wood = excluded.wood, at = excluded.at`),
    anyHolder: db.prepare('SELECT 1 AS x FROM holders LIMIT 1'),
    sweepOwned: db.prepare('DELETE FROM broom_owned WHERE holder NOT IN (SELECT id FROM holders)'),
    sweepEq: db.prepare('DELETE FROM broom_equipped WHERE holder NOT IN (SELECT id FROM holders)'),
  };

  const requireTx = (name) => { if (!db.isTransaction) throw new Error(`broom.${name} must run inside a transaction`); };

  /** One broom as stored, the starter included: { owned, level, fails }. A wood that is not owned is { owned: false }. */
  function broomOf(holderId, woodId) {
    if (!isHolder(holderId) || !woodById(woodId)) return { owned: false, level: 0, fails: 0 };
    const row = q.one.get(holderId, woodId);
    if (row) return { owned: true, level: Number(row.level), fails: Number(row.fails) };
    return { owned: woodId === STARTER_WOOD, level: 0, fails: 0 };
  }

  /** The wood the holder rides: the stored choice while it is still a wood they own, else the starter. */
  function equippedOf(holderId) {
    if (!isHolder(holderId)) return STARTER_WOOD;
    const wood = q.eq.get(holderId)?.wood;
    return wood && woodById(wood) && broomOf(holderId, wood).owned ? wood : STARTER_WOOD;
  }

  return {
    schemaId: BROOM_SCHEMA_ID,
    broomOf,
    equippedOf,

    /** -> { eq, owned: { <wood>: { lv, f } } } as broom_state sends it (the starter has no entry before its first press). */
    stateOf(holderId) {
      const owned = {};
      if (isHolder(holderId)) {
        for (const r of q.owned.all(holderId)) if (woodById(r.wood)) owned[r.wood] = { lv: Number(r.level), f: Number(r.fails) };
      }
      return { eq: equippedOf(holderId), owned };
    },

    /** The skin others see for this holder: { wood, level } of the broom it rides. */
    skinOf(holderId) {
      const wood = equippedOf(holderId);
      return { wood, level: broomOf(holderId, wood).level };
    },

    /** Write a broom's level and misses after a press. Inside the caller's transaction. */
    setInTx(holderId, woodId, level, fails) {
      requireTx('setInTx');
      if (!isHolder(holderId) || !woodById(woodId) || !isLevel(level) || !isFails(fails)) throw new Error('broom.setInTx: bad arguments');
      q.put.run(holderId, woodId, level, fails, now());
    },

    /** A bought wood, at +0. Inside the caller's transaction. -> false when it was already owned */
    addInTx(holderId, woodId) {
      requireTx('addInTx');
      if (!isHolder(holderId) || !woodById(woodId)) throw new Error('broom.addInTx: bad arguments');
      return Number(q.add.run(holderId, woodId, now()).changes) === 1;
    },

    /** Ride an owned wood. One statement, its own transaction. -> false when the wood is not owned */
    equip(holderId, woodId) {
      if (!isHolder(holderId) || !woodById(woodId)) return false;
      return tx(() => {
        if (!broomOf(holderId, woodId).owned) return false;
        q.eqPut.run(holderId, woodId, now());
        return true;
      });
    },

    /**
     * Rows of holders that no longer exist (a deleted account) go. Never on a database with no holder at all: an
     * empty holders table must not read as "everyone was deleted". -> rows deleted
     */
    sweep() {
      return tx(() => {
        if (!q.anyHolder.get()) return 0;
        return Number(q.sweepOwned.run().changes) + Number(q.sweepEq.run().changes);
      });
    },
  };
}
