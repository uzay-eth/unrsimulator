// Giant Snow Golem rows (docs/designs/snow-golem.md, section 4): one row per event, the durable damage snapshot of a
// defeat, one reward row per paid holder and defeat, and the per-holder Reno-day counters that cap the rewards. They
// live in YEAR's year.sqlite beside the economy's tables (through YEAR's handle and tx()), so a holder's XP deed, its
// Wolf Bucks and items and the golem rows of that payout commit in one transaction.
//
// The feature was never released before this schema, so there is one schema and no upgrade chain: anything else found
// under a golem_* name is refused at open (nothing written) and the Golem stays closed until an operator drops it.
// Tuning caps are enforced in code before every write; the CHECK bounds are generous structural limits.
import { randomInt } from 'node:crypto';
import {
  GOLEM_CHEST_KIND, GOLEM_DAILY_CHEST_CAP, GOLEM_DAILY_COSMETIC_CAP, GOLEM_DAILY_EVENTS_CAP, GOLEM_DAILY_WB_CAP,
  GOLEM_DAILY_XP_CAP, GOLEM_MIN_DAMAGE, GOLEM_REWARD_WB, GOLEM_REWARD_XP, golemRewardNote, isGolemWear, rollGolemRewards,
  validGolemEventId,
} from '../../shared/golem.js';

export const GOLEM_SCHEMA_ID = 'golem-1';

const DDL = [
  `CREATE TABLE golem_meta (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
) WITHOUT ROWID`,
  `CREATE TABLE golem_events (
  event_id      TEXT PRIMARY KEY,
  source        TEXT NOT NULL CHECK (source IN ('schedule', 'admin')),
  day_key       TEXT NOT NULL,
  started_at    INTEGER NOT NULL,
  ended_at      INTEGER,
  outcome       TEXT NOT NULL CHECK (outcome IN ('active', 'defeated', 'escaped', 'aborted')),
  max_hp        INTEGER NOT NULL CHECK (max_hp > 0),
  peak_players  INTEGER NOT NULL CHECK (peak_players >= 1),
  participants  INTEGER NOT NULL DEFAULT 0 CHECK (participants >= 0),
  qualifiers    INTEGER NOT NULL DEFAULT 0 CHECK (qualifiers >= 0),
  total_damage  INTEGER NOT NULL DEFAULT 0 CHECK (total_damage >= 0),
  top3_json     TEXT NOT NULL DEFAULT '[]'
) WITHOUT ROWID`,
  `CREATE TABLE golem_damage (
  event_id    TEXT    NOT NULL,
  holder      INTEGER NOT NULL,
  day_key     TEXT    NOT NULL,
  damage      INTEGER NOT NULL CHECK (damage >= 0),
  paid        INTEGER NOT NULL DEFAULT 0 CHECK (paid IN (0, 1)),
  recorded_at INTEGER NOT NULL,
  PRIMARY KEY (event_id, holder)
) WITHOUT ROWID`,
  `CREATE TABLE golem_rewards (
  event_id   TEXT    NOT NULL,
  holder     INTEGER NOT NULL,
  day_key    TEXT    NOT NULL,
  damage     INTEGER NOT NULL CHECK (damage >= 0),
  xp         INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0 AND xp <= 10000),
  silver     INTEGER NOT NULL DEFAULT 0 CHECK (silver >= 0 AND silver <= 10000),
  chest      INTEGER NOT NULL DEFAULT 0 CHECK (chest IN (0, 1)),
  cosmetic   TEXT    NOT NULL DEFAULT '',
  bound      INTEGER NOT NULL DEFAULT 0 CHECK (bound IN (0, 1)),
  granted_at INTEGER NOT NULL,
  PRIMARY KEY (event_id, holder)
) WITHOUT ROWID`,
  `CREATE TABLE golem_daily (
  holder      INTEGER NOT NULL,
  day_key     TEXT    NOT NULL,
  events_paid INTEGER NOT NULL DEFAULT 0 CHECK (events_paid >= 0 AND events_paid <= 100),
  xp_paid     INTEGER NOT NULL DEFAULT 0 CHECK (xp_paid >= 0 AND xp_paid <= 100000),
  silver_paid INTEGER NOT NULL DEFAULT 0 CHECK (silver_paid >= 0 AND silver_paid <= 100000),
  chests_paid INTEGER NOT NULL DEFAULT 0 CHECK (chests_paid >= 0 AND chests_paid <= 100),
  cosmetics   INTEGER NOT NULL DEFAULT 0 CHECK (cosmetics >= 0 AND cosmetics <= 100),
  PRIMARY KEY (holder, day_key)
) WITHOUT ROWID`,
];
const nameOf = (sql) => sql.match(/^CREATE TABLE (\w+)/)[1];
const EXPECTED = new Map(DDL.map((sql) => [nameOf(sql), sql]));

/** The exact objects a golem-1 database holds under golem_* names, as `type:name`, sorted. */
export const GOLEM_SCHEMA_OBJECTS = Object.freeze([...EXPECTED.keys()].map((n) => `table:${n}`).sort());
/** The CHECK bounds of golem_daily (a capped-SUM merge never goes past them). */
export const GOLEM_DAILY_SCHEMA_MAX = Object.freeze({ events_paid: 100, xp_paid: 100000, silver_paid: 100000, chests_paid: 100, cosmetics: 100 });
const DAILY_COLS = Object.keys(GOLEM_DAILY_SCHEMA_MAX);
const HOLDER_TABLES = ['golem_damage', 'golem_rewards', 'golem_daily'];
const MAX_DAMAGE = 1_000_000_000;

export class GolemSchemaError extends Error {}

const isHolder = (n) => Number.isSafeInteger(n) && n > 0;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** What is stored under golem_* names: 'none' | 'ok' | 'other' (with what was found, for the one log line). */
export function golemSchemaStatus(db) {
  const rows = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name LIKE 'golem\\_%' ESCAPE '\\' OR tbl_name LIKE 'golem\\_%' ESCAPE '\\'").all();
  if (!rows.length) return { state: 'none' };
  const names = rows.map((r) => `${r.type}:${r.name}`).sort();
  if (names.join() !== GOLEM_SCHEMA_OBJECTS.join()) return { state: 'other', found: names.join(' ') };
  for (const r of rows) if (r.sql !== EXPECTED.get(r.name)) return { state: 'other', found: `${r.name} differs` };
  let id = null;
  try { id = db.prepare("SELECT v FROM golem_meta WHERE k = 'schema_id'").get()?.v ?? null; } catch { id = null; }
  return id === GOLEM_SCHEMA_ID ? { state: 'ok' } : { state: 'other', found: `schema_id ${id}` };
}

/** The Golem's reward stream: its own source of whole numbers, never the economy's or the pets' (spec 3.2). */
export const defaultGolemRng = (n) => randomInt(n);

/**
 * Open (and on a database without it, create) the golem schema. Throws GolemSchemaError, with nothing written, when
 * something else is stored under golem_* names.
 * opts: { yearStore, now, golemRng(n) -> int in [0, n), log(ev, data) }
 */
export function openGolemStore({ yearStore, now = () => Date.now(), golemRng = defaultGolemRng, log = null } = {}) {
  const db = yearStore?.db;
  const tx = yearStore?.tx;
  if (!db || typeof tx !== 'function') throw new Error('golem store: the year store is not there');
  if (typeof golemRng !== 'function') throw new Error('golem store: golemRng must be a function');
  const say = (ev, data) => { try { log?.(ev, data); } catch { /* a log line never fails anything */ } };

  const st = golemSchemaStatus(db);
  if (st.state === 'other') throw new GolemSchemaError(`golem schema refused: ${st.found}`);
  if (st.state === 'none') {
    tx(() => {
      for (const sql of DDL) db.exec(sql);
      db.prepare("INSERT INTO golem_meta (k, v) VALUES ('schema_id', ?)").run(GOLEM_SCHEMA_ID);
    });
  }

  const q = {
    metaGet: db.prepare('SELECT v FROM golem_meta WHERE k = ?'),
    metaPut: db.prepare('INSERT INTO golem_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v'),
    event: db.prepare('SELECT * FROM golem_events WHERE event_id = ?'),
    eventIns: db.prepare(`INSERT INTO golem_events (event_id, source, day_key, started_at, ended_at, outcome, max_hp, peak_players)
      VALUES (?, ?, ?, ?, NULL, 'active', ?, ?) ON CONFLICT(event_id) DO NOTHING`),
    eventEnd: db.prepare(`UPDATE golem_events SET outcome = ?, ended_at = ?, max_hp = ?, peak_players = ?, participants = ?,
      qualifiers = ?, total_damage = ?, top3_json = ? WHERE event_id = ? AND outcome = 'active'`),
    activeAll: db.prepare("SELECT event_id FROM golem_events WHERE outcome = 'active'"),
    abortActive: db.prepare("UPDATE golem_events SET outcome = 'aborted', ended_at = ? WHERE outcome = 'active'"),
    damageIns: db.prepare(`INSERT INTO golem_damage (event_id, holder, day_key, damage, paid, recorded_at) VALUES (?, ?, ?, ?, 0, ?)
      ON CONFLICT(event_id, holder) DO UPDATE SET damage = MIN(${MAX_DAMAGE}, golem_damage.damage + excluded.damage)`),
    damageOne: db.prepare('SELECT * FROM golem_damage WHERE event_id = ? AND holder = ?'),
    damagePaid: db.prepare('UPDATE golem_damage SET paid = 1 WHERE event_id = ? AND holder = ?'),
    unpaid: db.prepare(`SELECT d.* FROM golem_damage d JOIN golem_events e ON e.event_id = d.event_id
      WHERE d.paid = 0 AND e.outcome = 'defeated' ORDER BY d.recorded_at, d.event_id, d.damage DESC, d.holder LIMIT ?`),
    unpaidOf: db.prepare('SELECT * FROM golem_damage WHERE event_id = ? AND paid = 0 ORDER BY damage DESC, holder'),
    unpaidCount: db.prepare("SELECT COUNT(*) AS n FROM golem_damage d JOIN golem_events e ON e.event_id = d.event_id WHERE d.paid = 0 AND e.outcome = 'defeated'"),
    reward: db.prepare('SELECT * FROM golem_rewards WHERE event_id = ? AND holder = ?'),
    rewardIns: db.prepare(`INSERT INTO golem_rewards (event_id, holder, day_key, damage, xp, silver, chest, cosmetic, bound, granted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    daily: db.prepare('SELECT * FROM golem_daily WHERE holder = ? AND day_key = ?'),
    dailyAdd: db.prepare(`INSERT INTO golem_daily (holder, day_key, events_paid, xp_paid, silver_paid, chests_paid, cosmetics)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(holder, day_key) DO UPDATE SET
        events_paid = MIN(${GOLEM_DAILY_SCHEMA_MAX.events_paid}, golem_daily.events_paid + excluded.events_paid),
        xp_paid = MIN(${GOLEM_DAILY_SCHEMA_MAX.xp_paid}, golem_daily.xp_paid + excluded.xp_paid),
        silver_paid = MIN(${GOLEM_DAILY_SCHEMA_MAX.silver_paid}, golem_daily.silver_paid + excluded.silver_paid),
        chests_paid = MIN(${GOLEM_DAILY_SCHEMA_MAX.chests_paid}, golem_daily.chests_paid + excluded.chests_paid),
        cosmetics = MIN(${GOLEM_DAILY_SCHEMA_MAX.cosmetics}, golem_daily.cosmetics + excluded.cosmetics)`),
    dailyOfHolder: db.prepare('SELECT * FROM golem_daily WHERE holder = ?'),
    rewardsOfHolder: db.prepare('SELECT * FROM golem_rewards WHERE holder = ?'),
    damageOfHolder: db.prepare('SELECT * FROM golem_damage WHERE holder = ?'),
    rewardMove: db.prepare('UPDATE golem_rewards SET holder = ? WHERE event_id = ? AND holder = ?'),
    damageMove: db.prepare('UPDATE golem_damage SET holder = ? WHERE event_id = ? AND holder = ?'),
    damageMerge: db.prepare(`UPDATE golem_damage SET damage = MIN(${MAX_DAMAGE}, damage + ?), paid = ? WHERE event_id = ? AND holder = ?`),
    delDaily: db.prepare('DELETE FROM golem_daily WHERE holder = ?'),
    delDamage: db.prepare('DELETE FROM golem_damage WHERE holder = ?'),
    delRewards: db.prepare('DELETE FROM golem_rewards WHERE holder = ?'),
    holder: db.prepare('SELECT id, kind, merged_into FROM holders WHERE id = ?'),
    anyHolder: db.prepare('SELECT 1 AS x FROM holders LIMIT 1'),
  };

  const requireTx = (name) => { if (!db.isTransaction) throw new Error(`golem.${name} must run inside a transaction`); };
  const inTx = (fn) => (db.isTransaction ? fn() : tx(fn));

  let spSeq = 0;
  /** fn inside its own SAVEPOINT; a throw rolls back only fn's writes, is logged, and returns `fallback`. */
  function guardedInTx(name, fn, fallback = null) {
    if (!db.isTransaction) {
      try { return tx(() => guardedInTx(name, fn, fallback)); } catch (err) {
        say('golem_err', { where: name, err: String(err?.message || err) });
        return fallback;
      }
    }
    const sp = `golem_sp_${++spSeq}`;
    try { db.exec(`SAVEPOINT ${sp}`); } catch (err) {
      say('golem_err', { where: name, err: String(err?.message || err) });
      return fallback;
    }
    try {
      const r = fn();
      db.exec(`RELEASE ${sp}`);
      return r;
    } catch (err) {
      try { db.exec(`ROLLBACK TO ${sp}`); db.exec(`RELEASE ${sp}`); } catch { /* the transaction is already gone */ }
      say('golem_err', { where: name, err: String(err?.message || err) });
      return fallback;
    }
  }

  // ---- meta ----
  const meta = (k) => q.metaGet.get(k)?.v ?? null;
  function metaJson(k) {
    const v = meta(k);
    if (v == null) return null;
    try { return JSON.parse(v); } catch { return null; }
  }
  function setMeta(k, v) {
    inTx(() => q.metaPut.run(k, typeof v === 'string' ? v : JSON.stringify(v)));
  }

  // ---- holders ----
  /** The live holder a holder id stands for now (a merged guest: its account). -> { id, kind } | null */
  function resolveHolder(holderId) {
    let id = Number(holderId);
    for (let i = 0; i < 8 && isHolder(id); i++) {
      const r = q.holder.get(id);
      if (!r) return null;
      if (r.merged_into == null) return { id: Number(r.id), kind: r.kind };
      id = Number(r.merged_into);
    }
    return null;
  }

  // ---- events ----
  function eventRow(eventId) {
    return typeof eventId === 'string' ? q.event.get(eventId) || null : null;
  }

  /** A new active event row. -> true when written (false: that event id already has a row). */
  function insertEventInTx({ eventId, source, dayKey, startedAt, maxHp, peakPlayers = 1 }) {
    requireTx('insertEventInTx');
    if (!validGolemEventId(eventId) || !DAY_RE.test(dayKey)) throw new Error('golem.insertEventInTx: bad arguments');
    return Number(q.eventIns.run(eventId, source, dayKey, startedAt, maxHp, Math.max(1, peakPlayers)).changes) === 1;
  }

  /**
   * End an active event: its outcome and counts, and on a defeat the durable damage snapshot ([{ holder, damage }]),
   * in one transaction. -> true when the event was active and is ended now.
   */
  function finishEvent(eventId, { outcome, endedAt, maxHp, peakPlayers, participants, qualifiers, totalDamage, top3 = [], damage = [] }) {
    return inTx(() => {
      const r = q.eventEnd.run(outcome, endedAt, maxHp, Math.max(1, peakPlayers), participants, qualifiers, totalDamage,
        JSON.stringify(top3), eventId);
      if (Number(r.changes) !== 1) return false;
      if (outcome === 'defeated') {
        const ev = eventRow(eventId);
        for (const d of damage) {
          const h = Number(d.holder);
          const dmg = Math.max(0, Math.min(MAX_DAMAGE, Math.floor(Number(d.damage) || 0)));
          if (!isHolder(h) || dmg <= 0) continue;
          q.damageIns.run(eventId, h, ev.day_key, dmg, endedAt);
        }
      }
      return true;
    });
  }

  /** Every event left 'active' (a crash mid-event) becomes 'aborted'. -> rows changed */
  function abortActive(at = now()) {
    return Number(inTx(() => q.abortActive.run(at)).changes);
  }

  // ---- daily counters ----
  function dailyOf(holderId, dayKey) {
    const r = q.daily.get(holderId, dayKey);
    return r
      ? { eventsPaid: Number(r.events_paid), xpPaid: Number(r.xp_paid), silverPaid: Number(r.silver_paid), chestsPaid: Number(r.chests_paid), cosmetics: Number(r.cosmetics) }
      : { eventsPaid: 0, xpPaid: 0, silverPaid: 0, chestsPaid: 0, cosmetics: 0 };
  }

  // ---- payout ----
  const unpaid = (limit = 200) => q.unpaid.all(Math.max(1, Math.min(10000, limit)));
  const unpaidOf = (eventId) => q.unpaidOf.all(eventId);
  const unpaidCount = () => Number(q.unpaidCount.get().n);

  /**
   * Pay one golem_damage row, in the caller's transaction (one holder's payout: its own transaction). The row is read
   * again first (a stale or already paid row: 'already'). A holder that is gone loses every golem row (never a paid row
   * left on a gone holder). A holder merged while the Golem was not hooked has its golem rows merged into its live
   * account first (capped-SUM daily counters, damage summed), so the account's day caps and its one reward per defeat
   * hold; then the account's row is the one paid. An already rewarded (event, holder) and a damage below
   * GOLEM_MIN_DAMAGE are marked paid with no reward. A refusal by the economy throws (the caller's transaction rolls
   * back and the row stays unpaid). deps: { econStore, yearStore, at }
   * -> { ok: true, code: 'paid' | 'capped' | 'below' | 'gone' | 'already', holder, eventId, damage, xp, silver, chest, cosmetic, bound, cappedWb, pending, rewarded }
   */
  function payRowInTx(row, { econStore, yearStore: ys = yearStore, at = now() } = {}) {
    requireTx('payRowInTx');
    const eventId = row.event_id;
    const h0 = Number(row.holder);
    const base = (damage) => ({ ok: true, eventId, damage, xp: 0, silver: 0, chest: 0, cosmetic: '', bound: 0, cappedWb: 0, pending: 0, rewarded: false });
    const cur0 = q.damageOne.get(eventId, h0);
    if (!cur0 || Number(cur0.paid) === 1) return { ...base(Number(cur0?.damage ?? row.damage) || 0), code: 'already', holder: h0 };
    const live = resolveHolder(h0);
    if (!live) { forgetInTx(h0); return { ...base(Number(cur0.damage)), code: 'gone', holder: h0 }; }
    let cur = cur0;
    if (live.id !== h0) {
      mergeInTx(h0, live.id); // h0 keeps no golem row
      cur = q.damageOne.get(eventId, live.id);
      if (!cur) return { ...base(Number(cur0.damage)), code: 'already', holder: live.id };
    }
    const damage = Number(cur.damage);
    const dayKey = cur.day_key;
    if (Number(cur.paid) === 1 || q.reward.get(eventId, live.id)) {
      q.damagePaid.run(eventId, live.id);
      return { ...base(damage), code: 'already', holder: live.id };
    }
    if (damage < GOLEM_MIN_DAMAGE) { q.damagePaid.run(eventId, live.id); return { ...base(damage), code: 'below', holder: live.id }; }
    const isGuest = live.kind === 'guest';
    const roll = rollGolemRewards(golemRng, dailyOf(live.id, dayKey), { isGuest });
    let xp = 0;
    let silver = 0;
    let pending = 0;
    if (roll.rewarded) {
      if (roll.xp > 0) {
        const g = ys.grantDeedInTx(live.id, `g:${eventId}`, roll.xp, 0, at);
        xp = g?.granted ? Math.max(0, Number(g.xp) || 0) : 0;
      }
      const items = [];
      if (roll.chest) items.push({ kind: GOLEM_CHEST_KIND, bound: isGuest, bindContents: isGuest });
      if (roll.cosmetic) items.push({ kind: roll.cosmetic, bound: isGuest });
      if (roll.silver > 0 || items.length) {
        if (typeof econStore?.golemRewardInTx !== 'function') throw new Error('golem: the economy has no reward seam');
        const e = econStore.golemRewardInTx(live.id, { silver: roll.silver, items, note: golemRewardNote(dayKey, eventId), at });
        if (!e?.ok) throw new Error(`golem: reward refused: ${e?.code ?? 'internal'}`);
        silver = Number(e.silver) || 0;
        pending = Number(e.pending) || 0;
      }
    }
    const out = {
      ...base(damage), holder: live.id, code: roll.rewarded ? 'paid' : 'capped', rewarded: roll.rewarded, xp, silver,
      chest: roll.chest, cosmetic: roll.cosmetic, bound: isGuest && (roll.chest || roll.cosmetic) ? 1 : 0,
      cappedWb: roll.rewarded ? Math.max(0, GOLEM_REWARD_WB - silver) : GOLEM_REWARD_WB, pending,
    };
    q.rewardIns.run(eventId, live.id, dayKey, Math.min(MAX_DAMAGE, damage), xp, silver, out.chest, out.cosmetic, out.bound, at);
    if (roll.rewarded) q.dailyAdd.run(live.id, dayKey, 1, xp, silver, out.chest, out.cosmetic ? 1 : 0);
    q.damagePaid.run(eventId, live.id);
    return out;
  }

  // ---- merge, forget, reconcile ----
  /**
   * A guest's golem rows into the account (spec 4): golem_daily by capped SUM per Reno day (never MAX: a guest's
   * 10 WB and the account's 10 WB make 20), golem_rewards rows moved where the account has none for that event, and
   * golem_damage rows moved, or summed into the account's row of the same event. A damage row of the account is paid
   * when the account holds a reward for that event, or when both rows were paid; otherwise it is unpaid, so the summed
   * damage is paid once. Then every guest row goes.
   */
  function mergeInTx(guestId, accountId) {
    requireTx('mergeInTx');
    if (!isHolder(guestId) || !isHolder(accountId) || guestId === accountId) return { ok: false, code: 'bad_args' };
    let moved = 0;
    for (const d of q.dailyOfHolder.all(guestId)) {
      q.dailyAdd.run(accountId, d.day_key, ...DAILY_COLS.map((c) => Number(d[c])));
    }
    for (const r of q.rewardsOfHolder.all(guestId)) {
      if (q.reward.get(r.event_id, accountId)) continue;
      q.rewardMove.run(accountId, r.event_id, guestId);
      moved++;
    }
    for (const r of q.damageOfHolder.all(guestId)) {
      const mine = q.damageOne.get(r.event_id, accountId);
      const rewarded = !!q.reward.get(r.event_id, accountId);
      if (!mine) {
        q.damageMove.run(accountId, r.event_id, guestId);
        moved++;
        if (rewarded) q.damagePaid.run(r.event_id, accountId);
        continue;
      }
      const paid = rewarded || (Number(mine.paid) === 1 && Number(r.paid) === 1) ? 1 : 0;
      q.damageMerge.run(Number(r.damage), paid, r.event_id, accountId);
    }
    forgetInTx(guestId);
    return { ok: true, moved };
  }

  function forgetInTx(holderId) {
    requireTx('forgetInTx');
    if (!isHolder(holderId)) return 0;
    return Number(q.delDaily.run(holderId).changes) + Number(q.delDamage.run(holderId).changes) + Number(q.delRewards.run(holderId).changes);
  }

  /**
   * Rows of holders merged while the Golem was not hooked move to their account now; rows of holders that no longer
   * exist go (never on a database with no holder at all). Run at open. -> { merged, deleted }
   */
  function reconcile() {
    return tx(() => {
      if (!q.anyHolder.get()) return { merged: 0, deleted: 0 };
      let mergedRan = () => true;
      try {
        const s = db.prepare('SELECT 1 AS x FROM econ_merged WHERE guest = ?');
        mergedRan = (id) => !!s.get(id);
      } catch { /* no economy tables */ }
      const ids = new Set();
      for (const t of HOLDER_TABLES) for (const r of db.prepare(`SELECT DISTINCT holder FROM ${t}`).all()) ids.add(Number(r.holder));
      let merged = 0;
      let deleted = 0;
      for (const id of ids) {
        const r = q.holder.get(id);
        if (!r) { deleted += forgetInTx(id); continue; }
        if (r.merged_into == null || !mergedRan(id)) continue;
        const live = resolveHolder(id);
        if (!live) { deleted += forgetInTx(id); continue; }
        mergeInTx(id, live.id);
        merged++;
      }
      return { merged, deleted };
    });
  }

  // ---- invariants ----
  /**
   * The golem invariants: at most one active event; every damage and reward row names an event (a reward only a
   * defeated one); per-row bounds; no rows of gone or merged holders; per (holder, day) the counters cover the reward
   * rows, and a holder no guest was merged into stays within the daily caps. -> [] when clean, else [{ code, ... }]
   */
  function checkGolemInvariants() {
    const problems = [];
    const active = q.activeAll.all();
    if (active.length > 1) problems.push({ code: 'golem_active_many', events: active.map((r) => r.event_id) });
    for (const r of db.prepare('SELECT event_id, source, day_key FROM golem_events').all()) {
      if (!validGolemEventId(r.event_id)) problems.push({ code: 'golem_event_id', eventId: r.event_id });
      if (!DAY_RE.test(r.day_key)) problems.push({ code: 'golem_event_day', eventId: r.event_id });
      if ((r.source === 'schedule') !== r.event_id.startsWith('reno-')) problems.push({ code: 'golem_event_source', eventId: r.event_id });
    }
    for (const r of db.prepare(`SELECT d.event_id, d.holder FROM golem_damage d LEFT JOIN golem_events e ON e.event_id = d.event_id
      WHERE e.event_id IS NULL OR e.outcome != 'defeated'`).all()) {
      problems.push({ code: 'golem_damage_event', eventId: r.event_id, holder: Number(r.holder) });
    }
    for (const r of db.prepare(`SELECT r.event_id, r.holder FROM golem_rewards r LEFT JOIN golem_events e ON e.event_id = r.event_id
      WHERE e.event_id IS NULL OR e.outcome != 'defeated'`).all()) {
      problems.push({ code: 'golem_reward_event', eventId: r.event_id, holder: Number(r.holder) });
    }
    for (const r of db.prepare('SELECT * FROM golem_rewards').all()) {
      const bad = [];
      if (Number(r.xp) > GOLEM_REWARD_XP) bad.push('xp');
      if (Number(r.silver) > GOLEM_REWARD_WB) bad.push('silver');
      if (r.cosmetic !== '' && !isGolemWear(r.cosmetic)) bad.push('cosmetic');
      if (Number(r.damage) < GOLEM_MIN_DAMAGE) bad.push('damage');
      if (Number(r.bound) === 1 && !Number(r.chest) && !r.cosmetic) bad.push('bound');
      if (bad.length) problems.push({ code: 'golem_reward_row', eventId: r.event_id, holder: Number(r.holder), fields: bad });
    }
    let mergedRan = () => true;
    try {
      const s = db.prepare('SELECT 1 AS x FROM econ_merged WHERE guest = ?');
      mergedRan = (id) => !!s.get(id);
    } catch { /* no economy tables: any retired holder counts */ }
    for (const table of HOLDER_TABLES) {
      for (const r of db.prepare(`SELECT DISTINCT holder FROM ${table}`).all()) {
        const h = Number(r.holder);
        const row = q.holder.get(h);
        if (!row) problems.push({ code: 'golem_holder_gone', table, holder: h });
        else if (row.merged_into != null && mergedRan(h)) problems.push({ code: 'golem_holder_retired', table, holder: h });
      }
    }
    const sums = new Map();
    for (const r of db.prepare(`SELECT holder, day_key, SUM(xp) AS xp, SUM(silver) AS silver, SUM(chest) AS chests, SUM(cosmetic != '') AS cosmetics
      FROM golem_rewards GROUP BY holder, day_key`).all()) {
      sums.set(`${r.holder}|${r.day_key}`, r);
    }
    const hasMergedGuest = db.prepare('SELECT 1 AS x FROM holders WHERE merged_into = ? LIMIT 1');
    for (const d of db.prepare('SELECT * FROM golem_daily').all()) {
      const s = sums.get(`${d.holder}|${d.day_key}`) || { xp: 0, silver: 0, chests: 0, cosmetics: 0 };
      const low = [];
      if (Number(d.xp_paid) < Number(s.xp)) low.push('xp_paid');
      if (Number(d.silver_paid) < Number(s.silver)) low.push('silver_paid');
      if (Number(d.chests_paid) < Number(s.chests)) low.push('chests_paid');
      if (Number(d.cosmetics) < Number(s.cosmetics)) low.push('cosmetics');
      if (low.length) problems.push({ code: 'golem_daily_short', holder: Number(d.holder), day: d.day_key, fields: low });
      if (hasMergedGuest.get(Number(d.holder))) continue; // a merge adds two holders' days (capped SUM): may pass one day's caps
      const over = [];
      if (Number(d.events_paid) > GOLEM_DAILY_EVENTS_CAP) over.push('events_paid');
      if (Number(d.xp_paid) > GOLEM_DAILY_XP_CAP) over.push('xp_paid');
      if (Number(d.silver_paid) > GOLEM_DAILY_WB_CAP) over.push('silver_paid');
      if (Number(d.chests_paid) > GOLEM_DAILY_CHEST_CAP) over.push('chests_paid');
      if (Number(d.cosmetics) > GOLEM_DAILY_COSMETIC_CAP) over.push('cosmetics');
      if (over.length) problems.push({ code: 'golem_daily_cap', holder: Number(d.holder), day: d.day_key, fields: over });
    }
    for (const [k, s] of sums) {
      const [holder, day] = k.split('|');
      if (!q.daily.get(Number(holder), day) && (Number(s.xp) || Number(s.silver) || Number(s.chests) || Number(s.cosmetics))) {
        problems.push({ code: 'golem_daily_missing', holder: Number(holder), day });
      }
    }
    return problems;
  }

  // ---- report ----
  /** Telemetry of the last `days` Reno days (by day_key >= cutoff). */
  function report({ days = 14, sinceDayKey = null, limit = 10 } = {}) {
    const cutoff = sinceDayKey || '0000-00-00';
    const byOutcome = {};
    for (const r of db.prepare('SELECT outcome, COUNT(*) AS n FROM golem_events WHERE day_key >= ? GROUP BY outcome').all(cutoff)) byOutcome[r.outcome] = Number(r.n);
    const agg = db.prepare(`SELECT COUNT(*) AS events, COALESCE(MAX(peak_players), 0) AS peak, COALESCE(SUM(participants), 0) AS participants,
      COALESCE(SUM(qualifiers), 0) AS qualifiers, COALESCE(SUM(total_damage), 0) AS damage FROM golem_events WHERE day_key >= ?`).get(cutoff);
    const paid = db.prepare(`SELECT COUNT(*) AS rows, COALESCE(SUM(xp), 0) AS xp, COALESCE(SUM(silver), 0) AS silver, COALESCE(SUM(chest), 0) AS chests,
      COALESCE(SUM(cosmetic != ''), 0) AS cosmetics, COALESCE(SUM(cosmetic = 'wear.top.golem-scarf'), 0) AS scarves,
      COALESCE(SUM(cosmetic = 'wear.hat.frost-crown'), 0) AS crowns, COALESCE(SUM(bound), 0) AS bound
      FROM golem_rewards WHERE day_key >= ?`).get(cutoff);
    const recent = db.prepare(`SELECT event_id, source, day_key, started_at, ended_at, outcome, max_hp, peak_players, participants, qualifiers,
      total_damage, top3_json FROM golem_events WHERE day_key >= ? ORDER BY started_at DESC LIMIT ?`).all(cutoff, Math.max(1, Math.min(100, limit)))
      .map((r) => ({
        eventId: r.event_id, source: r.source, dayKey: r.day_key, startedAt: Number(r.started_at), endedAt: r.ended_at == null ? null : Number(r.ended_at),
        outcome: r.outcome, maxHp: Number(r.max_hp), peakPlayers: Number(r.peak_players), participants: Number(r.participants),
        qualifiers: Number(r.qualifiers), totalDamage: Number(r.total_damage),
        top3: (() => { try { return JSON.parse(r.top3_json); } catch { return []; } })(),
      }));
    return {
      days,
      sinceDayKey: cutoff,
      events: Number(agg.events),
      byOutcome,
      peakPlayers: Number(agg.peak),
      participants: Number(agg.participants),
      qualifiers: Number(agg.qualifiers),
      totalDamage: Number(agg.damage),
      rewards: {
        rows: Number(paid.rows), xp: Number(paid.xp), silver: Number(paid.silver), chests: Number(paid.chests),
        cosmetics: Number(paid.cosmetics), scarves: Number(paid.scarves), crowns: Number(paid.crowns), bound: Number(paid.bound),
      },
      unpaid: unpaidCount(),
      recent,
    };
  }

  /**
   * The hook object the economy takes (econ.setGolemHooks). Each hook runs inside the economy's (or YEAR's)
   * transaction, in its own savepoint, and never throws. cb: { onMerge(guestId, accountId) } (in-memory work only)
   */
  function buildEconHooks({ onMerge = null } = {}) {
    return {
      onMergeInTx(guestId, accountId) {
        return guardedInTx('merge', () => {
          const r = mergeInTx(guestId, accountId);
          try { onMerge?.(guestId, accountId); } catch (err) { say('golem_err', { where: 'merge_cb', err: String(err?.message || err) }); }
          return r;
        }, { ok: false, code: 'internal' });
      },
      onForgetInTx(holderId) {
        return guardedInTx('forget', () => forgetInTx(holderId), 0);
      },
    };
  }

  return {
    schemaId: GOLEM_SCHEMA_ID,
    db,
    tx,
    inTx,
    guardedInTx,
    meta,
    metaJson,
    setMeta,
    resolveHolder,
    eventRow,
    hasEvent: (eventId) => !!eventRow(eventId),
    insertEventInTx,
    insertEvent: (row) => inTx(() => insertEventInTx(row)),
    finishEvent,
    abortActive,
    dailyOf: (holderId, dayKey) => (isHolder(holderId) && DAY_RE.test(dayKey) ? dailyOf(holderId, dayKey) : dailyOf(0, '')),
    rewardOf: (eventId, holderId) => q.reward.get(eventId, holderId) || null,
    damageOf: (eventId, holderId) => q.damageOne.get(eventId, holderId) || null,
    unpaid,
    unpaidOf,
    unpaidCount,
    payRowInTx,
    mergeInTx,
    forgetInTx,
    reconcile,
    checkGolemInvariants,
    report,
    buildEconHooks,
  };
}
