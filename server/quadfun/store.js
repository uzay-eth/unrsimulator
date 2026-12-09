// Quad Attractions rows (docs/designs/quad-attractions.md section 5): each holder's claw plays per Reno day, the
// keepsakes it has ever won, its food buffs, and its busker tips per Reno day. They live in YEAR's year.sqlite beside
// the economy's tables (through YEAR's own handle and tx()), so a Wolf Bucks charge, its keepsake and the rows it
// implies commit in one transaction. No display name is ever stored here: the tip board resolves names live.
//
// The feature was never released before this schema, so there is one schema and no upgrade chain: anything else found
// under a quadfun_* name is refused at open (nothing written) and the module stays closed until an operator drops it.
// The CHECK bounds below are generous structural limits; the real caps (CLAW_DAILY_CAP, BUSKER_TIP_DAILY_CAP) are
// enforced in code before every write and by checkQuadFunInvariants.
import { randomInt } from 'node:crypto';
import { renoDayKey } from '../../shared/academics.js';
import {
  BUSKER_BOARD_LIMIT, BUSKER_TIP_DAILY_CAP, CLAW_COST, CLAW_DAILY_CAP, FOOD_BUFF_IDS, foodById, foodStudyXpBonus,
  isClawItem, rollClawPrize, validTipAmount,
} from '../../shared/quadfun.js';

export const QUADFUN_SCHEMA_ID = 'quadfun-1';
export const QUADFUN_SCHEMA_VERSION = '1';
/** Daily rows (claw plays, tips) older than this many Reno days go at the sweep. */
export const QUADFUN_RETENTION_DAYS = 14;
const DAY_MS = 86400000;
const MAX_CHAIN = 32;

const DDL = [
  `CREATE TABLE quadfun_meta (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
) WITHOUT ROWID`,
  `CREATE TABLE quadfun_claw_daily (
  holder  INTEGER NOT NULL,
  day_key TEXT    NOT NULL,
  tries   INTEGER NOT NULL CHECK (tries >= 0 AND tries <= 1000),
  PRIMARY KEY (holder, day_key)
) WITHOUT ROWID`,
  `CREATE TABLE quadfun_claw_collection (
  holder    INTEGER NOT NULL,
  item_kind TEXT    NOT NULL,
  first_at  INTEGER NOT NULL,
  count     INTEGER NOT NULL CHECK (count >= 1 AND count <= 100000000),
  PRIMARY KEY (holder, item_kind)
) WITHOUT ROWID`,
  `CREATE TABLE quadfun_buffs (
  holder     INTEGER NOT NULL,
  buff_id    TEXT    NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (holder, buff_id)
) WITHOUT ROWID`,
  `CREATE TABLE quadfun_tips_daily (
  day_key    TEXT    NOT NULL,
  holder     INTEGER NOT NULL,
  total_wb   INTEGER NOT NULL CHECK (total_wb > 0 AND total_wb <= 1000000),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (day_key, holder)
) WITHOUT ROWID`,
];
const nameOf = (sql) => sql.match(/^CREATE TABLE (\w+)/)[1];
const EXPECTED = new Map(DDL.map((sql) => [nameOf(sql), sql]));
const DATA_TABLES = Object.freeze(['quadfun_claw_daily', 'quadfun_claw_collection', 'quadfun_buffs', 'quadfun_tips_daily']);

/** The exact objects a quadfun-1 database holds under quadfun_* names, as `type:name`, sorted. */
export const QUADFUN_SCHEMA_OBJECTS = Object.freeze([...EXPECTED.keys()].map((n) => `table:${n}`).sort());

export class QuadFunSchemaError extends Error {}

const isHolder = (n) => Number.isSafeInteger(n) && n > 0;
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const fail = (code, extra) => (extra ? { ok: false, code, ...extra } : { ok: false, code });
const BUFF_SET = new Set(FOOD_BUFF_IDS);

/** What is stored under quadfun_* names: 'none' | 'ok' | 'other' (with what was found, for the one log line). */
export function quadFunSchemaStatus(db) {
  const rows = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name LIKE 'quadfun\\_%' ESCAPE '\\' OR tbl_name LIKE 'quadfun\\_%' ESCAPE '\\'").all();
  if (!rows.length) return { state: 'none' };
  const names = rows.map((r) => `${r.type}:${r.name}`).sort();
  if (names.join() !== QUADFUN_SCHEMA_OBJECTS.join()) return { state: 'other', found: names.join(' ') };
  for (const r of rows) if (r.sql !== EXPECTED.get(r.name)) return { state: 'other', found: `${r.name} differs` };
  let id = null;
  try { id = db.prepare("SELECT v FROM quadfun_meta WHERE k = 'schema_id'").get()?.v ?? null; } catch { id = null; }
  return id === QUADFUN_SCHEMA_ID ? { state: 'ok' } : { state: 'other', found: `schema_id ${id}` };
}

/** The claw's source of whole numbers: crypto, never the economy's rng. */
export const defaultClawRng = (n) => randomInt(n);

/**
 * Open (and on a database without it, create) the quadfun schema. Throws QuadFunSchemaError, with nothing written,
 * when something else is stored under quadfun_* names.
 * opts: { yearStore, now, rng(n) -> int in [0, n), log(ev, data) }
 */
export function openQuadFunStore({ yearStore, now = () => Date.now(), rng = defaultClawRng, log = null } = {}) {
  const db = yearStore?.db;
  const tx = yearStore?.tx;
  if (!db || typeof tx !== 'function') throw new Error('quadfun store: the year store is not there');
  if (typeof rng !== 'function') throw new Error('quadfun store: rng must be a function');
  const say = (ev, data) => { try { log?.(ev, data); } catch { /* a log line never fails anything */ } };

  const st = quadFunSchemaStatus(db);
  if (st.state === 'other') throw new QuadFunSchemaError(`quadfun schema refused: ${st.found}`);
  if (st.state === 'none') {
    tx(() => {
      for (const sql of DDL) db.exec(sql);
      db.prepare("INSERT INTO quadfun_meta (k, v) VALUES ('schema_id', ?), ('schema_version', ?)").run(QUADFUN_SCHEMA_ID, QUADFUN_SCHEMA_VERSION);
    });
  }

  const q = {
    clawTries: db.prepare('SELECT tries FROM quadfun_claw_daily WHERE holder = ? AND day_key = ?'),
    clawAdd: db.prepare(`INSERT INTO quadfun_claw_daily (holder, day_key, tries) VALUES (?, ?, 1)
      ON CONFLICT(holder, day_key) DO UPDATE SET tries = tries + 1 WHERE tries < ?`),
    collAdd: db.prepare(`INSERT INTO quadfun_claw_collection (holder, item_kind, first_at, count) VALUES (?, ?, ?, 1)
      ON CONFLICT(holder, item_kind) DO UPDATE SET count = count + 1`),
    coll: db.prepare('SELECT item_kind FROM quadfun_claw_collection WHERE holder = ? ORDER BY item_kind'),
    buffPut: db.prepare(`INSERT INTO quadfun_buffs (holder, buff_id, expires_at) VALUES (?, ?, ?)
      ON CONFLICT(holder, buff_id) DO UPDATE SET expires_at = excluded.expires_at`),
    buffOne: db.prepare('SELECT expires_at FROM quadfun_buffs WHERE holder = ? AND buff_id = ?'),
    buffsOf: db.prepare('SELECT buff_id, expires_at FROM quadfun_buffs WHERE holder = ? AND expires_at > ? ORDER BY buff_id'),
    tipOf: db.prepare('SELECT total_wb FROM quadfun_tips_daily WHERE day_key = ? AND holder = ?'),
    tipAdd: db.prepare(`INSERT INTO quadfun_tips_daily (day_key, holder, total_wb, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(day_key, holder) DO UPDATE SET total_wb = total_wb + excluded.total_wb, updated_at = excluded.updated_at
      WHERE total_wb + excluded.total_wb <= ?`),
    board: db.prepare(`SELECT holder, total_wb FROM quadfun_tips_daily WHERE day_key = ?
      ORDER BY total_wb DESC, updated_at ASC, holder ASC LIMIT ?`),
    // merge: the guest's rows into the account, then gone (caps clamp, buffs never stack)
    mergeClaw: db.prepare(`INSERT INTO quadfun_claw_daily (holder, day_key, tries)
      SELECT ?, day_key, MIN(tries, ?) FROM quadfun_claw_daily WHERE holder = ? AND true
      ON CONFLICT(holder, day_key) DO UPDATE SET tries = MIN(?, tries + excluded.tries)`),
    mergeColl: db.prepare(`INSERT INTO quadfun_claw_collection (holder, item_kind, first_at, count)
      SELECT ?, item_kind, first_at, count FROM quadfun_claw_collection WHERE holder = ? AND true
      ON CONFLICT(holder, item_kind) DO UPDATE SET count = MIN(100000000, count + excluded.count),
        first_at = MIN(first_at, excluded.first_at)`),
    mergeBuffs: db.prepare(`INSERT INTO quadfun_buffs (holder, buff_id, expires_at)
      SELECT ?, buff_id, expires_at FROM quadfun_buffs WHERE holder = ? AND true
      ON CONFLICT(holder, buff_id) DO UPDATE SET expires_at = MAX(expires_at, excluded.expires_at)`),
    mergeTips: db.prepare(`INSERT INTO quadfun_tips_daily (day_key, holder, total_wb, updated_at)
      SELECT day_key, ?, MIN(total_wb, ?), updated_at FROM quadfun_tips_daily WHERE holder = ? AND true
      ON CONFLICT(day_key, holder) DO UPDATE SET total_wb = MIN(?, total_wb + excluded.total_wb),
        updated_at = MAX(updated_at, excluded.updated_at)`),
    del: DATA_TABLES.map((t) => db.prepare(`DELETE FROM ${t} WHERE holder = ?`)),
    holderRow: db.prepare('SELECT id, kind, pid, merged_into FROM holders WHERE id = ?'),
    anyHolder: db.prepare('SELECT 1 AS x FROM holders LIMIT 1'),
    retiredWithRows: db.prepare(`SELECT DISTINCT h.id AS id FROM holders h WHERE h.merged_into IS NOT NULL AND (
      EXISTS (SELECT 1 FROM quadfun_claw_daily x WHERE x.holder = h.id) OR EXISTS (SELECT 1 FROM quadfun_claw_collection x WHERE x.holder = h.id)
      OR EXISTS (SELECT 1 FROM quadfun_buffs x WHERE x.holder = h.id) OR EXISTS (SELECT 1 FROM quadfun_tips_daily x WHERE x.holder = h.id))
      ORDER BY h.id`),
    orphans: DATA_TABLES.map((t) => db.prepare(`DELETE FROM ${t} WHERE holder NOT IN (SELECT id FROM holders)`)),
    pruneBuffs: db.prepare('DELETE FROM quadfun_buffs WHERE expires_at <= ?'),
    pruneClaw: db.prepare('DELETE FROM quadfun_claw_daily WHERE day_key < ?'),
    pruneTips: db.prepare('DELETE FROM quadfun_tips_daily WHERE day_key < ?'),
  };

  const requireTx = (name) => { if (!db.isTransaction) throw new Error(`quadfun.${name} must run inside a transaction`); };

  // ---- reads ----
  const clawTriesOn = (holderId, day) => Number(q.clawTries.get(holderId, day)?.tries || 0);
  const tippedOn = (holderId, day) => Number(q.tipOf.get(day, holderId)?.total_wb || 0);

  /** True while the holder's buff runs at `at` (a row whose expires_at is still ahead). */
  function hasBuff(holderId, buffId, at = now()) {
    if (!isHolder(holderId) || !BUFF_SET.has(buffId)) return false;
    const r = q.buffOne.get(holderId, buffId);
    return !!r && Number(r.expires_at) > at;
  }

  /** The holder's running buffs at `at`: [{ id, expiresAt }], sorted by id. */
  function buffsOf(holderId, at = now()) {
    if (!isHolder(holderId)) return [];
    return q.buffsOf.all(holderId, at).filter((r) => BUFF_SET.has(r.buff_id)).map((r) => ({ id: r.buff_id, expiresAt: Number(r.expires_at) }));
  }

  /** Every claw keepsake kind the holder has ever won, sorted. */
  function collectionOf(holderId) {
    if (!isHolder(holderId)) return [];
    return q.coll.all(holderId).map((r) => r.item_kind).filter(isClawItem);
  }

  /** -> { day, clawLeft, clawCap, clawCost, collection, buffs, tippedToday, tipDailyCap } */
  function stateOf(holderId, at = now()) {
    const day = renoDayKey(at);
    const tries = isHolder(holderId) ? clawTriesOn(holderId, day) : 0;
    return {
      day,
      clawLeft: Math.max(0, CLAW_DAILY_CAP - tries),
      clawCap: CLAW_DAILY_CAP,
      clawCost: CLAW_COST,
      collection: collectionOf(holderId),
      buffs: buffsOf(holderId, at),
      tippedToday: isHolder(holderId) ? Math.min(BUSKER_TIP_DAILY_CAP, tippedOn(holderId, day)) : 0,
      tipDailyCap: BUSKER_TIP_DAILY_CAP,
    };
  }

  /** The day's top tippers: [{ holder, total }] (largest first; an earlier total first on a tie). No names here. */
  function boardRows(day, limit = BUSKER_BOARD_LIMIT) {
    if (!isDay(day)) return [];
    const n = Math.max(1, Math.min(BUSKER_BOARD_LIMIT, Number.isInteger(limit) ? limit : BUSKER_BOARD_LIMIT));
    return q.board.all(day, n).map((r) => ({ holder: Number(r.holder), total: Number(r.total_wb) }));
  }

  /** A holder row (kind, pid, retired) for the board's live name resolution, or null. */
  function holderInfo(holderId) {
    if (!isHolder(holderId)) return null;
    const r = q.holderRow.get(holderId);
    return r ? { id: Number(r.id), kind: r.kind, pid: r.pid ?? null, retired: r.merged_into != null } : null;
  }

  // ---- actions (inside the economy's request transaction; `spend` is econStore.quadfunSpendInTx for this holder) ----

  /**
   * One claw play: refused claw_cap once the Reno day has CLAW_DAILY_CAP plays; else one prize from the claw's rng and
   * one quadfun_claw spend (CLAW_COST WB and the bound keepsake together, or nothing). -> { ok, action, prize, silver,
   * clawLeft, day } | { ok: false, code }
   */
  function clawPlayInTx(holderId, { at = now(), spend } = {}) {
    requireTx('clawPlayInTx');
    if (!isHolder(holderId) || typeof spend !== 'function') return fail('bad_args');
    const day = renoDayKey(at);
    const tries = clawTriesOn(holderId, day);
    if (tries >= CLAW_DAILY_CAP) return fail('claw_cap', { clawLeft: 0 });
    const prize = rollClawPrize(rng);
    const s = spend({ silver: CLAW_COST, ledgerKind: 'quadfun_claw', itemKind: prize.id, qty: 1, bound: true, note: `${day}#${tries + 1}|${prize.id}`, at });
    if (!s || s.ok !== true) return s && typeof s === 'object' ? s : fail('internal');
    if (Number(q.clawAdd.run(holderId, day, CLAW_DAILY_CAP).changes) !== 1) throw new Error('quadfun: claw cap race');
    q.collAdd.run(holderId, prize.id, at);
    return { ok: true, action: 'claw', prize: prize.id, silver: CLAW_COST, clawLeft: Math.max(0, CLAW_DAILY_CAP - tries - 1), day };
  }

  /**
   * One food truck buy: one quadfun_food spend of the item's price, then its buff runs from `at` for its duration. A
   * buff already running is refreshed (its timer restarts), never stacked. -> { ok, action, itemId, buff, silver }
   */
  function foodBuyInTx(holderId, itemId, { at = now(), spend } = {}) {
    requireTx('foodBuyInTx');
    const item = foodById(itemId);
    if (!isHolder(holderId) || !item || typeof spend !== 'function') return fail('bad_args');
    const s = spend({ silver: item.price, ledgerKind: 'quadfun_food', note: `food:${item.id}`, at });
    if (!s || s.ok !== true) return s && typeof s === 'object' ? s : fail('internal');
    const expiresAt = at + item.durationMs;
    q.buffPut.run(holderId, item.buffId, expiresAt);
    return { ok: true, action: 'food', itemId: item.id, buff: { id: item.buffId, expiresAt }, silver: item.price };
  }

  /**
   * One busker tip: 1..500 WB, refused tip_cap when the Reno day's tips would pass BUSKER_TIP_DAILY_CAP; one quadfun_tip
   * spend and the day's total. -> { ok, action, amount, silver, tippedToday, day }
   */
  function tipInTx(holderId, amount, { at = now(), spend } = {}) {
    requireTx('tipInTx');
    if (!isHolder(holderId) || !validTipAmount(amount) || typeof spend !== 'function') return fail('bad_args');
    const day = renoDayKey(at);
    const had = tippedOn(holderId, day);
    if (had + amount > BUSKER_TIP_DAILY_CAP) return fail('tip_cap', { left: Math.max(0, BUSKER_TIP_DAILY_CAP - had), tippedToday: had });
    const s = spend({ silver: amount, ledgerKind: 'quadfun_tip', note: `tip:${day}`, at });
    if (!s || s.ok !== true) return s && typeof s === 'object' ? s : fail('internal');
    if (Number(q.tipAdd.run(day, holderId, amount, at, BUSKER_TIP_DAILY_CAP).changes) !== 1) throw new Error('quadfun: tip cap race');
    return { ok: true, action: 'tip', amount, silver: amount, tippedToday: had + amount, day };
  }

  // ---- merge, forget, sweep ----

  /**
   * A guest's rows into the account (spec 5): claw plays per day summed and clamped to CLAW_DAILY_CAP, the collection
   * united (counts summed), buffs by MAX(expires_at) (never stacked), tips per day summed and clamped to
   * BUSKER_TIP_DAILY_CAP. Every guest row goes.
   */
  function mergeInTx(guestId, accountId) {
    requireTx('mergeInTx');
    if (!isHolder(guestId) || !isHolder(accountId) || guestId === accountId) return fail('bad_args');
    q.mergeClaw.run(accountId, CLAW_DAILY_CAP, guestId, CLAW_DAILY_CAP);
    q.mergeColl.run(accountId, guestId);
    q.mergeBuffs.run(accountId, guestId);
    q.mergeTips.run(accountId, BUSKER_TIP_DAILY_CAP, guestId, BUSKER_TIP_DAILY_CAP);
    for (const d of q.del) d.run(guestId);
    return { ok: true };
  }

  function forgetInTx(holderId) {
    requireTx('forgetInTx');
    if (!isHolder(holderId)) return 0;
    let n = 0;
    for (const d of q.del) n += Number(d.run(holderId).changes);
    return n;
  }

  /** The live holder at the end of a holder's merged_into chain, or null (a broken chain, a cycle, a missing row). */
  function rootOf(holderId) {
    let id = holderId;
    const seen = new Set();
    for (let i = 0; i < MAX_CHAIN; i++) {
      const r = q.holderRow.get(id);
      if (!r) return null;
      if (r.merged_into == null) return Number(r.id);
      if (seen.has(id)) return null;
      seen.add(id);
      id = Number(r.merged_into);
    }
    return null;
  }

  /**
   * The startup and hourly sweep: rows left on retired holders (a merge made while QUAD_FUN was off) move along the
   * merged_into chain to its live holder (rows of a broken chain go); rows of holders that no longer exist go (never
   * on a database with no holder at all); expired buffs and daily rows older than QUADFUN_RETENTION_DAYS Reno days go.
   * -> { replayed, dropped, orphans, buffs, daily }
   */
  function sweepAndReplay(nowMs = now()) {
    const t = Number.isFinite(nowMs) ? nowMs : now();
    return tx(() => {
      const out = { replayed: 0, dropped: 0, orphans: 0, buffs: 0, daily: 0 };
      for (const r of q.retiredWithRows.all()) {
        const g = Number(r.id);
        const root = rootOf(g);
        if (root != null && root !== g) { mergeInTx(g, root); out.replayed++; } else { forgetInTx(g); out.dropped++; }
      }
      if (q.anyHolder.get()) for (const o of q.orphans) out.orphans += Number(o.run().changes);
      out.buffs = Number(q.pruneBuffs.run(t).changes);
      const cutoff = renoDayKey(t - QUADFUN_RETENTION_DAYS * DAY_MS);
      out.daily = Number(q.pruneClaw.run(cutoff).changes) + Number(q.pruneTips.run(cutoff).changes);
      if (out.replayed || out.dropped || out.orphans) say('quadfun_sweep', out);
      return out;
    });
  }

  /**
   * The quadfun invariants (spec 5): plays within 0..CLAW_DAILY_CAP, daily tips within 1..BUSKER_TIP_DAILY_CAP, known
   * buff ids and keepsake kinds, one row per (holder, buff), well-formed days, and no rows of a gone holder or of a
   * retired one whose economy merge has run. -> [] when clean, else [{ code, ... }]
   */
  function checkQuadFunInvariants() {
    const problems = [];
    for (const r of db.prepare('SELECT holder, day_key, tries FROM quadfun_claw_daily').all()) {
      const n = Number(r.tries);
      if (!(Number.isInteger(n) && n >= 0 && n <= CLAW_DAILY_CAP)) problems.push({ code: 'qf_claw_tries', holder: Number(r.holder), day: r.day_key, tries: n });
      if (!isDay(r.day_key)) problems.push({ code: 'qf_day', table: 'quadfun_claw_daily', holder: Number(r.holder), day: r.day_key });
    }
    for (const r of db.prepare('SELECT holder, day_key, total_wb FROM quadfun_tips_daily').all()) {
      const n = Number(r.total_wb);
      if (!(Number.isInteger(n) && n > 0 && n <= BUSKER_TIP_DAILY_CAP)) problems.push({ code: 'qf_tip_total', holder: Number(r.holder), day: r.day_key, total: n });
      if (!isDay(r.day_key)) problems.push({ code: 'qf_day', table: 'quadfun_tips_daily', holder: Number(r.holder), day: r.day_key });
    }
    for (const r of db.prepare('SELECT holder, buff_id FROM quadfun_buffs').all()) {
      if (!BUFF_SET.has(r.buff_id)) problems.push({ code: 'qf_buff_id', holder: Number(r.holder), buff: r.buff_id });
    }
    for (const r of db.prepare('SELECT holder, buff_id, COUNT(*) AS c FROM quadfun_buffs GROUP BY holder, buff_id HAVING c > 1').all()) {
      problems.push({ code: 'qf_buff_twice', holder: Number(r.holder), buff: r.buff_id, rows: Number(r.c) });
    }
    for (const r of db.prepare('SELECT holder, item_kind, count FROM quadfun_claw_collection').all()) {
      if (!isClawItem(r.item_kind) || !(Number(r.count) >= 1)) problems.push({ code: 'qf_collection', holder: Number(r.holder), kind: r.item_kind });
    }
    // A guest YEAR merged while the economy was off still owns its rows until the economy replays that merge (the
    // replay calls the merge hook) or the sweep moves them: only a merge the economy has run makes them a problem.
    let mergedRan = () => true;
    try {
      const s = db.prepare('SELECT 1 AS x FROM econ_merged WHERE guest = ?');
      mergedRan = (id) => !!s.get(id);
    } catch { /* no economy tables: any retired holder counts */ }
    for (const table of DATA_TABLES) {
      for (const r of db.prepare(`SELECT DISTINCT holder FROM ${table}`).all()) {
        const h = Number(r.holder);
        const row = q.holderRow.get(h);
        if (!row) problems.push({ code: 'qf_holder_gone', table, holder: h });
        else if (row.merged_into != null && mergedRan(h)) problems.push({ code: 'qf_holder_retired', table, holder: h });
      }
    }
    return problems;
  }

  /**
   * The hook object the economy takes (econ.setQuadFunHooks). The economy runs each in its own savepoint. The study
   * hooks only ever grant XP, through the economy's grantXp (a YEAR deed under a key the economy fixes, 0 WB, 0
   * credits), and only while the holder's churro buff runs.
   */
  function buildEconHooks() {
    const studyXp = (holderId, { baseXp, at, grantXp } = {}) => {
      if (typeof grantXp !== 'function') return 0;
      const t = Number.isFinite(at) ? at : now();
      if (!hasBuff(holderId, 'study_xp', t)) return 0;
      const bonus = foodStudyXpBonus(baseXp);
      return bonus > 0 ? Number(grantXp(bonus)) || 0 : 0;
    };
    return {
      onTaskClaimInTx(holderId, ctx = {}) { return ctx.paid === false ? 0 : studyXp(holderId, ctx); },
      onCourseSessionInTx(holderId, ctx = {}) { return studyXp(holderId, ctx); },
      onMergeInTx(guestId, accountId) { return mergeInTx(guestId, accountId); },
      onForgetInTx(holderId) { return forgetInTx(holderId); },
    };
  }

  return {
    schemaId: QUADFUN_SCHEMA_ID,
    db,
    tx,
    hasBuff,
    buffsOf,
    collectionOf,
    stateOf,
    boardRows,
    holderInfo,
    clawTriesOn: (holderId, day) => (isHolder(holderId) && isDay(day) ? clawTriesOn(holderId, day) : 0),
    tippedOn: (holderId, day) => (isHolder(holderId) && isDay(day) ? tippedOn(holderId, day) : 0),
    clawPlayInTx,
    foodBuyInTx,
    tipInTx,
    mergeInTx,
    forgetInTx,
    sweepAndReplay,
    checkQuadFunInvariants,
    buildEconHooks,
  };
}
