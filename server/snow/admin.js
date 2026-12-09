// Owner snow perk commands for server/admin/cli.js (`snow perk <pid> on|off`, `snow perk list`;
// docs/designs/owner-snow-perk.md section 3). They work on DATA_DIR/year.sqlite with the server running or stopped, and
// never create the snow_perks table: a database without it, or with anything else under snow_* names, is refused with
// nothing written. The running server reads the table every 2 s.
import { snowPerkQueries, snowPerkSchemaStatus, validPerkPid } from './perk-store.js';

const fail = (code, extra) => (extra ? { ok: false, code, ...extra } : { ok: false, code });

/** 'none' | 'ok' | 'other' plus what was found (the CLI says why it will not touch other tables). */
export function snowPerkSchema(db) {
  return snowPerkSchemaStatus(db);
}

function openOk(yearStore) {
  const db = yearStore?.db;
  if (!db) return fail('no_tables');
  const st = snowPerkSchemaStatus(db);
  if (st.state === 'none') return fail('no_tables');
  if (st.state !== 'ok') return fail('schema', { found: st.found });
  return { ok: true, q: snowPerkQueries(db) };
}

/**
 * Grant (on) or take back (off) the infinite-snow perk of `pid`. A grant that is already there keeps its first row.
 * -> { ok: true, changed } | { ok: false, code: 'no_tables' | 'schema' | 'bad_args', found? }
 */
export function setSnowPerk(yearStore, pid, on, { by = 'admin', at = Date.now() } = {}) {
  if (!validPerkPid(pid) || typeof on !== 'boolean') return fail('bad_args');
  const o = openOk(yearStore);
  if (!o.ok) return o;
  return o.q.setPerk(pid, on, { by, at });
}

/** -> { ok: true, rows: [{ pid, perk, grantedAt, grantedBy }] } (by grant time, then pid) | { ok: false, code, found? } */
export function listSnowPerks(yearStore) {
  const o = openOk(yearStore);
  if (!o.ok) return o;
  return { ok: true, rows: o.q.listPerks() };
}

/**
 * An account was deleted: its perk rows go, when there is a snow_perks table (none is created).
 * -> { ok: true, removed, present } | { ok: false, code: 'schema' | 'bad_args', found? }
 */
export function forgetSnowPerkIfPresent(yearStore, pid) {
  if (!validPerkPid(pid)) return fail('bad_args');
  const o = openOk(yearStore);
  if (!o.ok) return o.code === 'no_tables' ? { ok: true, removed: 0, present: false } : o;
  return { ok: true, removed: o.q.forget(pid), present: true };
}
