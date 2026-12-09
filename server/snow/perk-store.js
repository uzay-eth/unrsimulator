// Owner snow perks (docs/designs/owner-snow-perk.md, section 2): one row per account that holds a perk, in YEAR's
// year.sqlite (through YEAR's handle and tx()). The only perk is 'infinite_snow': the holder's carry never runs down.
//
// The table was never released before this schema, so there is one schema and no upgrade chain: anything else found
// under a snow_* name is refused at open (nothing written) and the perk stays off until an operator drops it. The
// running server creates the table; the admin tool (server/snow/admin.js) never does.
import { PID_RE } from '../chat/store.js';

export const SNOW_PERK_SCHEMA_ID = 'snow-perk-1';
export const INFINITE_SNOW_PERK = 'infinite_snow';

export const SNOW_PERK_DDL = "CREATE TABLE snow_perks (pid TEXT NOT NULL, perk TEXT NOT NULL CHECK (perk IN ('infinite_snow')), granted_at INTEGER NOT NULL, granted_by TEXT NOT NULL, PRIMARY KEY (pid, perk)) WITHOUT ROWID";

/** The exact objects a snow-perk-1 database holds under snow_* names, as `type:name`, sorted. */
export const SNOW_PERK_SCHEMA_OBJECTS = Object.freeze(['table:snow_perks']);

export class SnowPerkSchemaError extends Error {}

export const validPerkPid = (pid) => typeof pid === 'string' && PID_RE.test(pid);
const actorOf = (by) => String(by ?? 'admin').slice(0, 40) || 'admin';

/** What is stored under snow_* names: 'none' | 'ok' | 'other' (with what was found, for the one log line). */
export function snowPerkSchemaStatus(db) {
  const rows = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name LIKE 'snow\\_%' ESCAPE '\\' OR tbl_name LIKE 'snow\\_%' ESCAPE '\\'").all();
  if (!rows.length) return { state: 'none' };
  const names = rows.map((r) => `${r.type}:${r.name}`).sort();
  if (names.join() !== SNOW_PERK_SCHEMA_OBJECTS.join()) return { state: 'other', found: names.join(' ') };
  for (const r of rows) if (r.sql !== SNOW_PERK_DDL) return { state: 'other', found: `${r.name} differs` };
  return { state: 'ok' };
}

/** Prepared statements over an 'ok' snow_perks table (the server's store and the admin tool share them). */
export function snowPerkQueries(db) {
  const q = {
    has: db.prepare('SELECT 1 AS one FROM snow_perks WHERE pid = ? AND perk = ?'),
    ins: db.prepare('INSERT INTO snow_perks (pid, perk, granted_at, granted_by) VALUES (?, ?, ?, ?) ON CONFLICT(pid, perk) DO NOTHING'),
    del: db.prepare('DELETE FROM snow_perks WHERE pid = ? AND perk = ?'),
    delPid: db.prepare('DELETE FROM snow_perks WHERE pid = ?'),
    list: db.prepare('SELECT pid, perk, granted_at, granted_by FROM snow_perks ORDER BY granted_at, pid, perk'),
    pids: db.prepare('SELECT pid FROM snow_perks WHERE perk = ?'),
  };
  return {
    hasPerk(pid) {
      if (!validPerkPid(pid)) return false;
      return !!q.has.get(pid, INFINITE_SNOW_PERK);
    },
    /** -> { ok: true, changed } | { ok: false, code: 'bad_args' } */
    setPerk(pid, on, { by = 'admin', at = Date.now() } = {}) {
      if (!validPerkPid(pid) || typeof on !== 'boolean' || !Number.isSafeInteger(at) || at < 0) return { ok: false, code: 'bad_args' };
      const r = on ? q.ins.run(pid, INFINITE_SNOW_PERK, at, actorOf(by)) : q.del.run(pid, INFINITE_SNOW_PERK);
      return { ok: true, changed: Number(r.changes) > 0 };
    },
    listPerks() {
      return q.list.all().map((r) => ({ pid: r.pid, perk: r.perk, grantedAt: Number(r.granted_at), grantedBy: r.granted_by }));
    },
    allInfinitePids() {
      const out = new Set();
      for (const r of q.pids.all(INFINITE_SNOW_PERK)) if (validPerkPid(r.pid)) out.add(r.pid);
      return out;
    },
    /** Every perk row of `pid` goes (an account deleted). -> rows removed */
    forget(pid) {
      if (!validPerkPid(pid)) return 0;
      return Number(q.delPid.run(pid).changes);
    },
  };
}

/**
 * Open (and on a database without it, create) the snow_perks table. Throws SnowPerkSchemaError, with nothing written,
 * when something else is stored under snow_* names.
 * opts: { yearStore, now }
 */
export function openSnowPerkStore({ yearStore, now = () => Date.now() } = {}) {
  const db = yearStore?.db;
  const tx = yearStore?.tx;
  if (!db || typeof tx !== 'function') throw new Error('snow perk store: the year store is not there');
  const st = snowPerkSchemaStatus(db);
  if (st.state === 'other') throw new SnowPerkSchemaError(`snow perk schema refused: ${st.found}`);
  if (st.state === 'none') {
    tx(() => {
      // the check again inside the write lock: another process may have created it meanwhile
      const again = snowPerkSchemaStatus(db);
      if (again.state === 'other') throw new SnowPerkSchemaError(`snow perk schema refused: ${again.found}`);
      if (again.state === 'none') db.exec(SNOW_PERK_DDL);
    });
  }
  const q = snowPerkQueries(db);
  return {
    schemaId: SNOW_PERK_SCHEMA_ID,
    db,
    tx,
    hasPerk: (pid) => q.hasPerk(pid),
    setPerk: (pid, on, { by = 'server', at = now() } = {}) => q.setPerk(pid, on, { by, at }),
    listPerks: () => q.listPerks(),
    allInfinitePids: () => q.allInfinitePids(),
    forget: (pid) => q.forget(pid),
  };
}
