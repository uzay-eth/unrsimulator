// Companion pet rows (docs/designs/pets.md, section 4): each holder's pet roster (XP and custom name per species), the
// one active pet, and the per-Reno-day counters that cap XP, walking minutes, Book Chest rolls and drops. They live in
// YEAR's year.sqlite beside the economy's tables (through YEAR's own handle and tx()), so a Wolf Bucks charge, a Bag item
// write and the pet rows it implies commit in one transaction.
//
// The feature was never released before this schema, so there is one schema and no upgrade chain: anything else found
// under a pet_* name is refused at open (nothing written) and the module stays closed until an operator drops it.
//
// Level is never stored: it is always petLevelOfXp(xp). Tuning caps (max XP, daily caps) are enforced here before every
// write; the CHECK bounds below are generous structural limits so a retune never needs a schema change.
import { randomInt } from 'node:crypto';
import { renoDayKey } from '../../shared/academics.js';
import { TASK_REWARD } from '../../shared/econ.js';
import {
  PET_DAILY_CHEST_ROLLS, PET_DAILY_DROPS_MAX, PET_DAILY_WALK_MAX_MIN, PET_DAILY_XP_CAP, PET_MAX_XP, PET_XP_SOURCES,
  isPetKind, petByKind, petDisplayName, petLevelOfXp, petStudyXpBonus, petStudyXpBonusPct, petTaskSilverBonus,
  rollPetDrop,
} from '../../shared/pets.js';

export const PET_SCHEMA_ID = 'pets-1';

const DDL = [
  `CREATE TABLE pet_meta (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
) WITHOUT ROWID`,
  `CREATE TABLE pet_owned (
  holder     INTEGER NOT NULL,
  kind       TEXT    NOT NULL,
  name       TEXT    NOT NULL DEFAULT '',
  xp         INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0 AND xp <= 1000000),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (holder, kind)
) WITHOUT ROWID`,
  `CREATE TABLE pet_active (
  holder     INTEGER PRIMARY KEY,
  kind       TEXT    NOT NULL,
  updated_at INTEGER NOT NULL
) WITHOUT ROWID`,
  `CREATE TABLE pet_daily (
  holder       INTEGER NOT NULL,
  day_key      TEXT    NOT NULL,
  xp_earned    INTEGER NOT NULL DEFAULT 0 CHECK (xp_earned >= 0 AND xp_earned <= 100000),
  walk_minutes INTEGER NOT NULL DEFAULT 0 CHECK (walk_minutes >= 0 AND walk_minutes <= 1440),
  chest_rolls  INTEGER NOT NULL DEFAULT 0 CHECK (chest_rolls >= 0 AND chest_rolls <= 1000),
  drops_today  INTEGER NOT NULL DEFAULT 0 CHECK (drops_today >= 0 AND drops_today <= 100),
  PRIMARY KEY (holder, day_key)
) WITHOUT ROWID`,
];
const nameOf = (sql) => sql.match(/^CREATE TABLE (\w+)/)[1];
const EXPECTED = new Map(DDL.map((sql) => [nameOf(sql), sql]));

/** The exact objects a pets-1 database holds under pet_* names, as `type:name`, sorted. */
export const PET_SCHEMA_OBJECTS = Object.freeze([...EXPECTED.keys()].map((n) => `table:${n}`).sort());

export class PetSchemaError extends Error {}

const isHolder = (n) => Number.isSafeInteger(n) && n > 0;
const NO_GAIN = Object.freeze({ gained: 0, leveledUp: false });

/** What is stored under pet_* names: 'none' | 'ok' | 'other' (with what was found, for the one log line). */
export function petSchemaStatus(db) {
  const rows = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name LIKE 'pet\\_%' ESCAPE '\\' OR tbl_name LIKE 'pet\\_%' ESCAPE '\\'").all();
  if (!rows.length) return { state: 'none' };
  // WITHOUT ROWID tables keep their primary key in the table itself: a pets-1 database has exactly the four tables
  const names = rows.map((r) => `${r.type}:${r.name}`).sort();
  if (names.join() !== PET_SCHEMA_OBJECTS.join()) return { state: 'other', found: names.join(' ') };
  for (const r of rows) if (r.sql !== EXPECTED.get(r.name)) return { state: 'other', found: `${r.name} differs` };
  let id = null;
  try { id = db.prepare("SELECT v FROM pet_meta WHERE k = 'schema_id'").get()?.v ?? null; } catch { id = null; }
  return id === PET_SCHEMA_ID ? { state: 'ok' } : { state: 'other', found: `schema_id ${id}` };
}

/** The pet drop stream: its own source of whole numbers, never the economy's rng (spec 3.2). */
export const defaultPetRng = (n) => randomInt(n);

/**
 * Open (and on a database without it, create) the pet schema. Throws PetSchemaError, with nothing written, when
 * something else is stored under pet_* names.
 * opts: { yearStore, now, petRng(n) -> int in [0, n), log(ev, data) }
 */
export function openPetStore({ yearStore, now = () => Date.now(), petRng = defaultPetRng, log = null } = {}) {
  const db = yearStore?.db;
  const tx = yearStore?.tx;
  if (!db || typeof tx !== 'function') throw new Error('pet store: the year store is not there');
  if (typeof petRng !== 'function') throw new Error('pet store: petRng must be a function');
  const say = (ev, data) => { try { log?.(ev, data); } catch { /* a log line never fails anything */ } };

  const st = petSchemaStatus(db);
  if (st.state === 'other') throw new PetSchemaError(`pet schema refused: ${st.found}`);
  if (st.state === 'none') {
    tx(() => {
      for (const sql of DDL) db.exec(sql);
      db.prepare("INSERT INTO pet_meta (k, v) VALUES ('schema_id', ?)").run(PET_SCHEMA_ID);
    });
  }

  // The economy's item rows, read only: prepared on first use (the economy creates its tables when it opens, which
  // may be after this store on a fresh database).
  const lazy = (sql) => { let st = null; return { get: (...a) => (st ||= db.prepare(sql)).get(...a) }; };
  const q = {
    sealOne: lazy("SELECT id FROM econ_items WHERE holder = ? AND kind = ? AND place = 'bag' AND bound = 1 LIMIT 1"),
    sealCount: lazy("SELECT COUNT(*) AS n FROM econ_items WHERE holder = ? AND kind = ? AND place = 'bag' AND bound = 1"),
    item: lazy('SELECT * FROM econ_items WHERE id = ? AND holder = ?'),
    active: db.prepare('SELECT kind FROM pet_active WHERE holder = ?'),
    activePut: db.prepare(`INSERT INTO pet_active (holder, kind, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(holder) DO UPDATE SET kind = excluded.kind, updated_at = excluded.updated_at`),
    activeDel: db.prepare('DELETE FROM pet_active WHERE holder = ?'),
    owned: db.prepare('SELECT kind, name, xp FROM pet_owned WHERE holder = ? ORDER BY kind'),
    ownedOne: db.prepare('SELECT kind, name, xp FROM pet_owned WHERE holder = ? AND kind = ?'),
    ownedAdd: db.prepare(`INSERT INTO pet_owned (holder, kind, name, xp, created_at, updated_at) VALUES (?, ?, '', 0, ?, ?)
      ON CONFLICT(holder, kind) DO NOTHING`),
    ownedName: db.prepare('UPDATE pet_owned SET name = ?, updated_at = ? WHERE holder = ? AND kind = ?'),
    ownedXpMin: db.prepare('UPDATE pet_owned SET xp = MAX(xp, ?), updated_at = ? WHERE holder = ? AND kind = ?'),
    ownedXpAdd: db.prepare('UPDATE pet_owned SET xp = xp + ?, updated_at = ? WHERE holder = ? AND kind = ? AND xp + ? <= ?'),
    daily: db.prepare('SELECT xp_earned, walk_minutes, chest_rolls, drops_today FROM pet_daily WHERE holder = ? AND day_key = ?'),
    dailyAdd: db.prepare('INSERT INTO pet_daily (holder, day_key) VALUES (?, ?) ON CONFLICT(holder, day_key) DO NOTHING'),
    dailyXp: db.prepare('UPDATE pet_daily SET xp_earned = xp_earned + ? WHERE holder = ? AND day_key = ? AND xp_earned + ? <= ?'),
    dailyWalk: db.prepare('UPDATE pet_daily SET walk_minutes = walk_minutes + 1 WHERE holder = ? AND day_key = ? AND walk_minutes < ?'),
    dailyChest: db.prepare('UPDATE pet_daily SET chest_rolls = chest_rolls + 1 WHERE holder = ? AND day_key = ? AND chest_rolls < ?'),
    dailyDrop: db.prepare('UPDATE pet_daily SET drops_today = drops_today + 1 WHERE holder = ? AND day_key = ? AND drops_today < ?'),
    mergeDaily: db.prepare(`INSERT INTO pet_daily (holder, day_key, xp_earned, walk_minutes, chest_rolls, drops_today)
      SELECT ?, day_key, xp_earned, walk_minutes, chest_rolls, drops_today FROM pet_daily WHERE holder = ?
      ON CONFLICT(holder, day_key) DO UPDATE SET
        xp_earned = MAX(pet_daily.xp_earned, excluded.xp_earned),
        walk_minutes = MAX(pet_daily.walk_minutes, excluded.walk_minutes),
        chest_rolls = MAX(pet_daily.chest_rolls, excluded.chest_rolls),
        drops_today = MAX(pet_daily.drops_today, excluded.drops_today)`),
    mergeOwned: db.prepare(`INSERT INTO pet_owned (holder, kind, name, xp, created_at, updated_at)
      SELECT ?, kind, name, MIN(xp, ?), created_at, ? FROM pet_owned WHERE holder = ?
      ON CONFLICT(holder, kind) DO UPDATE SET
        xp = MAX(pet_owned.xp, excluded.xp),
        name = CASE WHEN TRIM(pet_owned.name) = '' THEN excluded.name ELSE pet_owned.name END,
        updated_at = excluded.updated_at`),
    delOwned: db.prepare('DELETE FROM pet_owned WHERE holder = ?'),
    delActive: db.prepare('DELETE FROM pet_active WHERE holder = ?'),
    delDaily: db.prepare('DELETE FROM pet_daily WHERE holder = ?'),
    anyHolder: db.prepare('SELECT 1 AS x FROM holders LIMIT 1'),
    sweepOwned: db.prepare('DELETE FROM pet_owned WHERE holder NOT IN (SELECT id FROM holders)'),
    sweepActive: db.prepare('DELETE FROM pet_active WHERE holder NOT IN (SELECT id FROM holders)'),
    sweepDaily: db.prepare('DELETE FROM pet_daily WHERE holder NOT IN (SELECT id FROM holders)'),
  };

  const requireTx = (name) => { if (!db.isTransaction) throw new Error(`pets.${name} must run inside a transaction`); };
  /** Run fn in the caller's transaction, or in a fresh one when there is none. */
  const inTx = (fn) => (db.isTransaction ? fn() : tx(fn));

  let spSeq = 0;
  /**
   * Run fn inside its own SAVEPOINT (opening a transaction when none is open). A throw rolls back only what fn wrote,
   * is logged, and returns `fallback`: a pet hook never aborts the economy's or YEAR's transaction around it.
   */
  function guardedInTx(name, fn, fallback = null) {
    if (!db.isTransaction) {
      try { return tx(() => guardedInTx(name, fn, fallback)); } catch (err) {
        say('pet_err', { where: name, err: String(err?.message || err) });
        return fallback;
      }
    }
    const sp = `pet_sp_${++spSeq}`;
    try { db.exec(`SAVEPOINT ${sp}`); } catch (err) {
      say('pet_err', { where: name, err: String(err?.message || err) });
      return fallback;
    }
    try {
      const r = fn();
      db.exec(`RELEASE ${sp}`);
      return r;
    } catch (err) {
      try { db.exec(`ROLLBACK TO ${sp}`); db.exec(`RELEASE ${sp}`); } catch { /* the transaction is already gone */ }
      say('pet_err', { where: name, err: String(err?.message || err) });
      return fallback;
    }
  }

  // ---- reads ----
  function hasBoundBagSeal(holderId, kind) {
    if (!isHolder(holderId) || !isPetKind(kind)) return false;
    return !!q.sealOne.get(holderId, kind);
  }

  /** The holder's econ_items row of this id (any place), or null. */
  function bagPetItem(holderId, itemId) {
    if (!isHolder(holderId) || !Number.isSafeInteger(itemId) || itemId <= 0) return null;
    return q.item.get(itemId, holderId) || null;
  }

  function ownedRow(holderId, kind) {
    const r = q.ownedOne.get(holderId, kind);
    return r ? { kind: r.kind, name: String(r.name ?? ''), xp: Number(r.xp) } : null;
  }

  function activeInfo(kind, name, xp) {
    const lv = petLevelOfXp(xp);
    const p = petByKind(kind);
    return {
      kind,
      species: p.species,
      name,
      display: petDisplayName(kind, name),
      xp: lv.xp,
      level: lv.level,
      curLevelXp: lv.curLevelXp,
      nextLevelXp: lv.nextLevelXp,
      intoLevel: lv.intoLevel,
      needForNext: lv.needForNext,
      max: lv.max,
      wbBonus: petTaskSilverBonus(lv.level),
      xpBonusPct: petStudyXpBonusPct(lv.level),
    };
  }

  /**
   * The stored active pet as it would be valid, without writing: null when none is set, and { stale: true } when the
   * row no longer has a bound Bag seal (or names something that is not a pet).
   */
  function peekActive(holderId) {
    if (!isHolder(holderId)) return null;
    const a = q.active.get(holderId);
    if (!a) return null;
    if (!isPetKind(a.kind) || !q.sealOne.get(holderId, a.kind)) return { stale: true, kind: a.kind };
    const o = ownedRow(holderId, a.kind);
    return activeInfo(a.kind, o ? o.name : '', o ? o.xp : 0);
  }

  /**
   * The holder's valid active pet, inside the caller's transaction. A pet_active row whose species has no bound Bag
   * seal any more (destroyed, merged away, an admin change) is deleted here and null returned. A missing roster row is
   * put back (xp 0) so the active pet always has one.
   */
  function validActiveInTx(holderId) {
    requireTx('validActiveInTx');
    if (!isHolder(holderId)) return null;
    const a = q.active.get(holderId);
    if (!a) return null;
    if (!isPetKind(a.kind) || !q.sealOne.get(holderId, a.kind)) {
      q.activeDel.run(holderId);
      return null;
    }
    let o = ownedRow(holderId, a.kind);
    if (!o) {
      const t = now();
      q.ownedAdd.run(holderId, a.kind, t, t);
      o = ownedRow(holderId, a.kind);
    }
    return activeInfo(a.kind, o.name, o.xp);
  }

  /** validActiveInTx outside a transaction: reads first and writes only when a stale row must go. */
  function validActive(holderId) {
    if (db.isTransaction) return validActiveInTx(holderId);
    const p = peekActive(holderId);
    if (!p || !p.stale) return p;
    return tx(() => validActiveInTx(holderId));
  }

  function dailyOf(holderId, dayKey) {
    const r = q.daily.get(holderId, dayKey);
    return r
      ? { xpEarned: Number(r.xp_earned), walkMinutes: Number(r.walk_minutes), chestRolls: Number(r.chest_rolls), dropsToday: Number(r.drops_today) }
      : { xpEarned: 0, walkMinutes: 0, chestRolls: 0, dropsToday: 0 };
  }

  /** -> { active, owned: { [kind]: { name, xp, level } }, dailyXp, dailyCap } (a stale active row is cleared). */
  function stateOf(holderId, at = now()) {
    if (!isHolder(holderId)) return { active: null, owned: {}, dailyXp: 0, dailyCap: PET_DAILY_XP_CAP };
    const active = validActive(holderId);
    const owned = {};
    for (const r of q.owned.all(holderId)) {
      if (!isPetKind(r.kind)) continue;
      owned[r.kind] = { name: String(r.name ?? ''), xp: Number(r.xp), level: petLevelOfXp(Number(r.xp)).level };
    }
    return { active, owned, dailyXp: Math.min(PET_DAILY_XP_CAP, dailyOf(holderId, renoDayKey(at)).xpEarned), dailyCap: PET_DAILY_XP_CAP };
  }

  // ---- writes (inside the caller's transaction) ----
  function ensureOwnedInTx(holderId, kind, at = now()) {
    requireTx('ensureOwnedInTx');
    if (!isHolder(holderId) || !isPetKind(kind)) throw new Error('pets.ensureOwnedInTx: bad arguments');
    return Number(q.ownedAdd.run(holderId, kind, at, at).changes) === 1;
  }

  function setActiveInTx(holderId, kind, at = now()) {
    requireTx('setActiveInTx');
    if (!isHolder(holderId) || !isPetKind(kind)) throw new Error('pets.setActiveInTx: bad arguments');
    q.ownedAdd.run(holderId, kind, at, at);
    q.activePut.run(holderId, kind, at);
  }

  function clearActiveInTx(holderId) {
    requireTx('clearActiveInTx');
    if (!isHolder(holderId)) return false;
    return Number(q.activeDel.run(holderId).changes) === 1;
  }

  function setNameInTx(holderId, kind, name, at = now()) {
    requireTx('setNameInTx');
    if (!isHolder(holderId) || !isPetKind(kind) || typeof name !== 'string') throw new Error('pets.setNameInTx: bad arguments');
    return Number(q.ownedName.run(name, at, holderId, kind).changes) === 1;
  }

  /** Raise a pet's XP to at least minXp (clamped to 0..PET_MAX_XP), creating its roster row. -> the XP now */
  function setMinXpInTx(holderId, kind, minXp, at = now()) {
    requireTx('setMinXpInTx');
    if (!isHolder(holderId) || !isPetKind(kind)) throw new Error('pets.setMinXpInTx: bad arguments');
    const x = Math.max(0, Math.min(PET_MAX_XP, Math.floor(Number(minXp) || 0)));
    q.ownedAdd.run(holderId, kind, at, at);
    q.ownedXpMin.run(x, at, holderId, kind);
    return ownedRow(holderId, kind).xp;
  }

  /**
   * Pet XP to the holder's valid active pet, capped before the write by the daily cap and the max XP. `walkMin` also
   * counts one walking minute against PET_DAILY_WALK_MAX_MIN (nothing at all is written once it is reached).
   * -> { gained, leveledUp, oldLevel?, level?, kind?, species?, name?, wbBonus?, xpBonusPct?, source }
   */
  function awardXpInTx(holderId, amount, { source = null, at = now(), walkMin = false } = {}) {
    requireTx('awardXpInTx');
    const amt = Math.floor(Number(amount));
    if (!isHolder(holderId) || !(amt > 0)) return NO_GAIN;
    const active = validActiveInTx(holderId);
    if (!active || active.xp >= PET_MAX_XP) return NO_GAIN;
    const day = renoDayKey(at);
    q.dailyAdd.run(holderId, day);
    const daily = dailyOf(holderId, day);
    const roomDay = Math.max(0, PET_DAILY_XP_CAP - daily.xpEarned);
    const roomPet = Math.max(0, PET_MAX_XP - active.xp);
    const gain = Math.min(amt, roomDay, roomPet);
    if (gain <= 0) return NO_GAIN;
    if (walkMin) {
      if (daily.walkMinutes >= PET_DAILY_WALK_MAX_MIN) return NO_GAIN;
      if (Number(q.dailyWalk.run(holderId, day, PET_DAILY_WALK_MAX_MIN).changes) !== 1) return NO_GAIN;
    }
    if (Number(q.dailyXp.run(gain, holderId, day, gain, PET_DAILY_XP_CAP).changes) !== 1) throw new Error('pets: daily xp race');
    if (Number(q.ownedXpAdd.run(gain, at, holderId, active.kind, gain, PET_MAX_XP).changes) !== 1) throw new Error('pets: pet xp race');
    const oldLevel = active.level;
    const level = petLevelOfXp(active.xp + gain).level;
    return {
      gained: gain,
      leveledUp: level > oldLevel,
      oldLevel,
      level,
      xp: active.xp + gain,
      kind: active.kind,
      species: active.species,
      name: petDisplayName(active.kind, active.name),
      wbBonus: petTaskSilverBonus(level),
      xpBonusPct: petStudyXpBonusPct(level),
      source,
    };
  }

  /**
   * One Book Chest's pet roll: only for the first PET_DAILY_CHEST_ROLLS chests of the Reno day and while no pet dropped
   * that day. -> the dropped kind, or null
   */
  function rollChestDropInTx(holderId, at = now()) {
    requireTx('rollChestDropInTx');
    if (!isHolder(holderId)) return null;
    const day = renoDayKey(at);
    q.dailyAdd.run(holderId, day);
    const d = dailyOf(holderId, day);
    if (d.chestRolls >= PET_DAILY_CHEST_ROLLS || d.dropsToday >= PET_DAILY_DROPS_MAX) return null;
    if (Number(q.dailyChest.run(holderId, day, PET_DAILY_CHEST_ROLLS).changes) !== 1) return null;
    const kind = rollPetDrop(petRng, 'chest');
    if (!kind) return null;
    if (Number(q.dailyDrop.run(holderId, day, PET_DAILY_DROPS_MAX).changes) !== 1) return null;
    return kind;
  }

  /** One passed course's pet roll, while no pet dropped that Reno day. -> the dropped kind, or null */
  function rollCourseDropInTx(holderId, at = now()) {
    requireTx('rollCourseDropInTx');
    if (!isHolder(holderId)) return null;
    const day = renoDayKey(at);
    q.dailyAdd.run(holderId, day);
    if (dailyOf(holderId, day).dropsToday >= PET_DAILY_DROPS_MAX) return null;
    const kind = rollPetDrop(petRng, 'course');
    if (!kind) return null;
    if (Number(q.dailyDrop.run(holderId, day, PET_DAILY_DROPS_MAX).changes) !== 1) return null;
    return kind;
  }

  /**
   * A guest's pet rows into the account (spec 4.2). pet_daily merges by MAX per day (a same-day sign-in never doubles
   * a cap). With `carried` (the guest's items came along) the roster merges by MAX(xp), the guest's name kept only
   * where the account has none, and the guest's active pet is adopted when the account has no valid one and now holds
   * a bound Bag seal of it. Every guest row goes.
   */
  function mergeInTx(guestId, accountId, { carried = false, at = now() } = {}) {
    requireTx('mergeInTx');
    if (!isHolder(guestId) || !isHolder(accountId) || guestId === accountId) return { ok: false, code: 'bad_args' };
    q.mergeDaily.run(accountId, guestId);
    let adopted = null;
    if (carried === true) {
      const guestActive = q.active.get(guestId)?.kind || null;
      q.mergeOwned.run(accountId, PET_MAX_XP, at, guestId);
      if (guestActive && isPetKind(guestActive) && !validActiveInTx(accountId) && q.sealOne.get(accountId, guestActive)) {
        q.activePut.run(accountId, guestActive, at);
        adopted = guestActive;
      }
    }
    q.delOwned.run(guestId);
    q.delActive.run(guestId);
    q.delDaily.run(guestId);
    return { ok: true, adopted };
  }

  function forgetInTx(holderId) {
    requireTx('forgetInTx');
    if (!isHolder(holderId)) return 0;
    return Number(q.delOwned.run(holderId).changes) + Number(q.delActive.run(holderId).changes) + Number(q.delDaily.run(holderId).changes);
  }

  /**
   * Rows of holders that no longer exist go. Never on a database with no holder at all: an empty holders table must
   * not read as "everyone was deleted". -> rows deleted
   */
  function sweepOrphans() {
    return tx(() => {
      if (!q.anyHolder.get()) return 0;
      return Number(q.sweepOwned.run().changes) + Number(q.sweepActive.run().changes) + Number(q.sweepDaily.run().changes);
    });
  }

  /**
   * The economy's destroy rule for pet seals: the holder's only bound Bag seal of the species it has summoned cannot
   * go. -> null (allowed) | 'pet_active'
   */
  function canDestroyInTx(holderId, row) {
    if (!isHolder(holderId) || !row || !isPetKind(row.kind) || Number(row.bound) !== 1) return null;
    const a = q.active.get(holderId);
    if (!a || a.kind !== row.kind) return null;
    return Number(q.sealCount.get(holderId, row.kind).n) <= 1 ? 'pet_active' : null;
  }

  /**
   * The pet invariants (spec 10): known kinds, XP in range, an active pet has its roster row and a bound Bag seal, no
   * rows of a gone or merged holder, daily counters within their caps. -> [] when clean, else [{ code, ... }]
   */
  function checkPetInvariants() {
    const problems = [];
    for (const r of db.prepare('SELECT holder, kind, xp FROM pet_owned').all()) {
      if (!isPetKind(r.kind)) problems.push({ code: 'pet_kind', table: 'pet_owned', holder: Number(r.holder), kind: r.kind });
      const xp = Number(r.xp);
      if (!Number.isInteger(xp) || xp < 0 || xp > PET_MAX_XP) problems.push({ code: 'pet_xp', holder: Number(r.holder), kind: r.kind, xp });
    }
    for (const r of db.prepare('SELECT holder, kind FROM pet_active').all()) {
      const h = Number(r.holder);
      if (!isPetKind(r.kind)) { problems.push({ code: 'pet_kind', table: 'pet_active', holder: h, kind: r.kind }); continue; }
      if (!q.ownedOne.get(h, r.kind)) problems.push({ code: 'pet_active_owned', holder: h, kind: r.kind });
      if (!q.sealOne.get(h, r.kind)) problems.push({ code: 'pet_active_seal', holder: h, kind: r.kind });
    }
    // A guest YEAR merged while the economy was off still owns its rows until the economy replays that merge (the
    // replay calls the merge hook): only a merge the economy has run makes rows of a retired holder a problem.
    let mergedRan = () => true;
    try {
      const st = db.prepare('SELECT 1 AS x FROM econ_merged WHERE guest = ?');
      mergedRan = (id) => !!st.get(id);
    } catch { /* no economy tables: any retired holder counts */ }
    const holderRow = db.prepare('SELECT merged_into FROM holders WHERE id = ?');
    for (const table of ['pet_owned', 'pet_active', 'pet_daily']) {
      for (const r of db.prepare(`SELECT DISTINCT holder FROM ${table}`).all()) {
        const h = Number(r.holder);
        const row = holderRow.get(h);
        if (!row) problems.push({ code: 'pet_holder_gone', table, holder: h });
        else if (row.merged_into != null && mergedRan(h)) problems.push({ code: 'pet_holder_retired', table, holder: h });
      }
    }
    for (const r of db.prepare('SELECT holder, day_key, xp_earned, walk_minutes, chest_rolls, drops_today FROM pet_daily').all()) {
      const bad = [];
      if (Number(r.xp_earned) < 0 || Number(r.xp_earned) > PET_DAILY_XP_CAP) bad.push('xp_earned');
      if (Number(r.walk_minutes) < 0 || Number(r.walk_minutes) > PET_DAILY_WALK_MAX_MIN) bad.push('walk_minutes');
      if (Number(r.chest_rolls) < 0 || Number(r.chest_rolls) > PET_DAILY_CHEST_ROLLS) bad.push('chest_rolls');
      if (Number(r.drops_today) < 0 || Number(r.drops_today) > PET_DAILY_DROPS_MAX) bad.push('drops_today');
      if (bad.length) problems.push({ code: 'pet_daily', holder: Number(r.holder), day: r.day_key, fields: bad });
    }
    return problems;
  }

  /**
   * The hook object the economy takes (econ.setPetHooks). Every hook runs inside the economy's (or YEAR's)
   * transaction, in its own savepoint, and never throws: a failure is logged and skipped, and the player's task, read,
   * session, chest or course stands. The callbacks run inside that transaction too, so they must only schedule work for
   * after the commit (never send from them).
   * cb: { onXpResult(holderId, res), onLevelUp(holderId, res), onStateChanged(holderId, why) }
   */
  function buildEconHooks({ onXpResult = null, onStateChanged = null, onLevelUp = null } = {}) {
    const cb = (fn, ...args) => { try { fn?.(...args); } catch (err) { say('pet_err', { where: 'hook_cb', err: String(err?.message || err) }); } };
    const award = (holderId, amount, source, at) => {
      const r = awardXpInTx(holderId, amount, { source, at });
      if (r.gained > 0) {
        cb(onXpResult, holderId, r);
        if (r.leveledUp) cb(onLevelUp, holderId, r);
      }
      return r;
    };
    const timeOf = (at) => (Number.isFinite(at) ? at : now());
    // grantPetDrop answers true, or false / { ok: false } when the economy refused the item
    const dropOk = (g) => g !== false && !(g && typeof g === 'object' && g.ok === false);

    return {
      canDestroyInTx(holderId, row) {
        if (!row || !isPetKind(row.kind)) return null;
        try { return canDestroyInTx(holderId, row); } catch (err) {
          say('pet_err', { where: 'canDestroy', err: String(err?.message || err) });
          return Number(row.bound) === 1 ? 'pet_active' : null; // cannot tell: keep the seal (fail closed, nothing aborts)
        }
      },
      onAfterDestroyInTx(holderId, row, at) {
        if (!row || !isPetKind(row.kind)) return;
        guardedInTx('afterDestroy', () => {
          const had = q.active.get(holderId)?.kind || null;
          validActiveInTx(holderId);
          const has = q.active.get(holderId)?.kind || null;
          if (had !== has) cb(onStateChanged, holderId, 'destroy');
        });
        void at;
      },
      onChestOpenInTx(holderId, { chestRow = null, bindOut = 0, opened = null, at, grantPetDrop } = {}) {
        void chestRow; void opened;
        if (typeof grantPetDrop !== 'function') return null;
        return guardedInTx('chestDrop', () => {
          const kind = rollChestDropInTx(holderId, timeOf(at));
          if (!kind) return null;
          const g = grantPetDrop(kind, Number(bindOut) === 1 ? 1 : 0, 'chest');
          if (!dropOk(g)) throw new Error(`pet drop grant refused: ${g?.code ?? 'false'}`);
          cb(onStateChanged, holderId, 'drop');
          return kind;
        }, null);
      },
      onCourseRewardInTx(holderId, { courseId = null, at, grantPetDrop } = {}) {
        const t = timeOf(at);
        const xp = guardedInTx('courseXp', () => award(holderId, PET_XP_SOURCES.course, 'course', t), NO_GAIN);
        const drop = typeof grantPetDrop !== 'function' ? null : guardedInTx('courseDrop', () => {
          const kind = rollCourseDropInTx(holderId, t);
          if (!kind) return null;
          const g = grantPetDrop(kind, 0, `course:${courseId}`);
          if (!dropOk(g)) throw new Error(`pet drop grant refused: ${g?.code ?? 'false'}`);
          cb(onStateChanged, holderId, 'drop');
          return kind;
        }, null);
        return { petGain: xp.gained, drop };
      },
      onTaskClaimInTx(holderId, { seq, dayKey, paid = false, at, creditBonus, grantDeed } = {}) {
        const none = { petSilver: 0, petXp: 0, petGain: 0 };
        return guardedInTx('taskClaim', () => {
          const t = timeOf(at);
          const active = validActiveInTx(holderId);
          if (!active) return none;
          let petSilver = 0;
          let petXp = 0;
          if (paid === true) {
            const wb = petTaskSilverBonus(active.level);
            const xpBonus = petStudyXpBonus(active.level, TASK_REWARD.xp);
            if (typeof creditBonus === 'function' && wb > 0) {
              const c = creditBonus(wb, `${dayKey}#${seq} ${active.kind} lv${active.level}`);
              petSilver = Math.max(0, Number(typeof c === 'object' && c ? c.silver : c) || 0);
            }
            if (typeof grantDeed === 'function' && xpBonus > 0) {
              grantDeed(`p:t:${holderId}:${seq}`, xpBonus);
              petXp = xpBonus;
            }
            if (petXp > 0) cb(onStateChanged, holderId, 'study_bonus');
          }
          const r = award(holderId, PET_XP_SOURCES.task, 'task', t);
          return { petSilver, petXp, petGain: r.gained };
        }, none);
      },
      onBookReadInTx(holderId, { kind = null, courseId = null, at } = {}) {
        void kind; void courseId;
        const r = guardedInTx('bookRead', () => award(holderId, PET_XP_SOURCES.book, 'book', timeOf(at)), NO_GAIN);
        return { petGain: r.gained };
      },
      onCourseSessionInTx(holderId, { courseId, sessionN, baseXp, at, grantDeed } = {}) {
        const none = { petXp: 0, petGain: 0 };
        return guardedInTx('courseSession', () => {
          const active = validActiveInTx(holderId);
          if (!active) return none;
          let petXp = 0;
          const bonus = petStudyXpBonus(active.level, Number(baseXp));
          if (typeof grantDeed === 'function' && bonus > 0) {
            grantDeed(`p:c:${holderId}:${courseId}:${sessionN}`, bonus);
            petXp = bonus;
            cb(onStateChanged, holderId, 'study_bonus');
          }
          const r = award(holderId, PET_XP_SOURCES.lesson, 'lesson', timeOf(at));
          return { petXp, petGain: r.gained };
        }, none);
      },
      onMergeInTx(guestId, accountId, { carried = false, at } = {}) {
        return guardedInTx('merge', () => {
          const r = mergeInTx(guestId, accountId, { carried: carried === true, at: timeOf(at) });
          cb(onStateChanged, accountId, 'merge');
          return r;
        }, { ok: false, code: 'internal' });
      },
      onForgetInTx(holderId) {
        return guardedInTx('forget', () => forgetInTx(holderId), 0);
      },
    };
  }

  return {
    schemaId: PET_SCHEMA_ID,
    db,
    tx,
    inTx,
    guardedInTx,
    hasBoundBagSeal,
    bagPetItem,
    ownedRow: (holderId, kind) => (isHolder(holderId) && isPetKind(kind) ? ownedRow(holderId, kind) : null),
    peekActive,
    validActiveInTx,
    validActive,
    dailyOf: (holderId, at = now()) => (isHolder(holderId) ? dailyOf(holderId, renoDayKey(at)) : dailyOf(0, '')),
    stateOf,
    ensureOwnedInTx,
    setActiveInTx,
    clearActiveInTx,
    setNameInTx,
    setMinXpInTx,
    awardXpInTx,
    rollChestDropInTx,
    rollCourseDropInTx,
    mergeInTx,
    forgetInTx,
    sweepOrphans,
    canDestroyInTx,
    checkPetInvariants,
    buildEconHooks,
  };
}
