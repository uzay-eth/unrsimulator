// Snow Golem operator commands for server/admin/cli.js (`golem spawn-now`, `golem report`; docs/designs/snow-golem.md
// section 5.3). They work on DATA_DIR/year.sqlite with the server running or stopped, and never create the golem
// tables: a database without them, or with anything else under golem_* names, is refused with nothing written.
// A spawn request is a row the running server polls (golem_meta 'spawn_req', every second); it expires after 60 s.
import { randomBytes } from 'node:crypto';
import { golemDayKey } from '../../shared/golem.js';
import { openGolemStore, golemSchemaStatus } from './store.js';

const fail = (code, extra) => (extra ? { ok: false, code, ...extra } : { ok: false, code });

/** 'none' | 'ok' | 'other' plus what was found (the CLI says why it will not touch other tables). */
export function golemSchema(db) {
  return golemSchemaStatus(db);
}

/**
 * Ask the running server for an event now. Refuses (writing nothing) without the golem-1 tables.
 * -> { ok: true, id, requestedAt, warnSec, force } | { ok: false, code: 'no_tables' | 'schema' | 'bad_args', found? }
 */
export function requestSpawn(db, { warnSec = 0, force = false, by = 'admin', at = Date.now() } = {}) {
  if (!Number.isInteger(warnSec) || warnSec < 0 || warnSec > 3600) return fail('bad_args');
  const st = golemSchemaStatus(db);
  if (st.state === 'none') return fail('no_tables');
  if (st.state !== 'ok') return fail('schema', { found: st.found });
  const id = `req-${at}-${randomBytes(4).toString('hex')}`;
  const req = { id, requestedAt: at, warnSec, force: force === true, by: String(by || 'admin').slice(0, 40) };
  db.prepare('INSERT INTO golem_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run('spawn_req', JSON.stringify(req));
  return { ok: true, ...req };
}

/** The last request the server consumed and what came of it, or null. */
export function lastSpawnResult(db) {
  if (golemSchemaStatus(db).state !== 'ok') return null;
  const v = db.prepare("SELECT v FROM golem_meta WHERE k = 'last_spawn_req_result'").get()?.v;
  try { return v ? JSON.parse(v) : null; } catch { return null; }
}

/**
 * Event and reward telemetry of the last `days` Reno days plus the invariants (golem, and the economy's when there).
 * -> { ok: true, report, golemProblems, econProblems, lines } | { ok: false, code }
 */
export function golemReport(yearStore, econStore, { days = 14, at = Date.now() } = {}) {
  if (!Number.isInteger(days) || days < 1 || days > 400) return fail('bad_args');
  const st = golemSchemaStatus(yearStore.db);
  if (st.state === 'none') return fail('no_tables');
  if (st.state !== 'ok') return fail('schema', { found: st.found });
  const store = openGolemStore({ yearStore });
  const since = golemDayKey(at - (days - 1) * 86_400_000);
  const report = store.report({ days, sinceDayKey: since });
  const golemProblems = store.checkGolemInvariants();
  let econProblems = null;
  if (econStore) { try { econProblems = econStore.checkInvariants(); } catch { econProblems = null; } }
  const outcomes = ['active', 'defeated', 'escaped', 'aborted'].map((o) => `${o}=${report.byOutcome[o] || 0}`).join(' ');
  const rw = report.rewards;
  const lines = [
    `Snow Golem report: ${days} Reno day(s) since ${since}`,
    `events: ${report.events} (${outcomes}); peak players ${report.peakPlayers}; participants ${report.participants}; qualifiers ${report.qualifiers}; damage ${report.totalDamage}`,
    `rewards: ${rw.rows} payouts; XP ${rw.xp}; Wolf Bucks ${rw.silver}; Book Chests ${rw.chests}; cosmetics ${rw.cosmetics} (scarves ${rw.scarves}, crowns ${rw.crowns}); bound drops ${rw.bound}; unpaid rows ${report.unpaid}`,
    'recent:',
    ...(report.recent.length ? report.recent.map((e) => `  ${e.eventId} ${e.outcome} max_hp=${e.maxHp} peak=${e.peakPlayers} participants=${e.participants} qualifiers=${e.qualifiers} damage=${e.totalDamage} top=${e.top3.map((x) => `${x.rank}:holder ${x.holder} (${x.damage})`).join(', ') || '-'}`) : ['  (none)']),
    `invariants: golem ${golemProblems.length ? `NOT clean (${golemProblems.length})` : 'clean'}; econ ${econProblems == null ? 'not checked' : econProblems.length ? `NOT clean (${econProblems.length})` : 'clean'}`,
  ];
  return { ok: true, report, golemProblems, econProblems, lines };
}
