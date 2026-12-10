// Server-authoritative academic progress & credits store (DATA_DIR/year.sqlite; node:sqlite).
// Stores per-holder XP, credits, declared department, unique deeds (buildings, landmarks, NPCs, quests), and attended
// classes in WAL-mode SQLite (0600) with atomic BEGIN IMMEDIATE transactions so two simultaneous tabs can never
// double-count a deed, quest, or class. Ambient bots never touch this file.
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, closeSync, existsSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir, ensureDataDir } from '../chat/store.js';
import { bool } from '../core/config.js';
import {
  BASE_MAX_CREDITS, BOOKS_PER_COURSE, DECLARE_MIN_LEVEL, MAX_CREDITS_120, MAX_DAILY_SESSIONS,
  courseById, coursesForCatalog, coursesForDepartment, levelOfXp, renoDayKey,
  selectNextDepartmentCourse, standingForCredits, totalXpForLevel, validDepartmentId,
} from '../../shared/academics.js';
import { NEVADAFIT_QUEST_ID } from '../../shared/econ.js';

// First-10-min starter: the one deed whose first write YEAR reports to ECON (econ.onQuestDeedInTx) inside grantDeed.
const NEVADAFIT_DEED_KEY = `q:${NEVADAFIT_QUEST_ID}`;

export function isNoDailyCapEnabled(env = process.env) {
  return bool(env?.NO_DAILY_CAP, false);
}

export function isCredits120Enabled(env = process.env) {
  return bool(env?.CREDITS_120, false);
}

export const GUEST_TTL_MS = 60 * 86400000;
export const MAX_TOTAL_XP = 10_000_000;
const MAX_DEED_KEY = 80;
/** Undeclared holders stop earning XP at exactly Level DECLARE_MIN_LEVEL (0 overflow) until they declare a major. */
export const MAX_UNDECLARED_XP = totalXpForLevel(DECLARE_MIN_LEVEL, 0);

/**
 * XP actually payable to `row` for a requested gain of `dxp`. Declared holders get everything. Undeclared holders may
 * climb to MAX_UNDECLARED_XP and no further; a legacy undeclared holder already above it keeps every point it has and
 * earns 0 more (XP is never lowered here).
 */
export function payableXp(row, dxp, cap = MAX_UNDECLARED_XP) {
  const gain = Math.max(0, Math.floor(Number(dxp) || 0));
  if (!gain || validDepartmentId(row?.department)) return gain;
  const total = Math.max(0, Number(row?.total_xp || 0));
  return Math.max(0, Math.min(gain, cap - total));
}

const MIGRATIONS = [
  `
  CREATE TABLE holders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('account', 'guest')),
    pid TEXT UNIQUE,
    token_hash TEXT UNIQUE,
    department TEXT,
    total_xp INTEGER NOT NULL DEFAULT 0,
    credits INTEGER NOT NULL DEFAULT 0,
    metres REAL NOT NULL DEFAULT 0,
    minutes INTEGER NOT NULL DEFAULT 0,
    created INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    merged_into INTEGER,
    merged_at INTEGER,
    CHECK (
      (kind = 'account' AND pid IS NOT NULL AND token_hash IS NULL) OR
      (kind = 'guest' AND pid IS NULL AND token_hash IS NOT NULL)
    )
  );
  CREATE TABLE deeds (
    holder INTEGER NOT NULL,
    deed_key TEXT NOT NULL,
    xp INTEGER NOT NULL DEFAULT 0,
    credits INTEGER NOT NULL DEFAULT 0,
    at INTEGER NOT NULL,
    PRIMARY KEY (holder, deed_key)
  );
  CREATE TABLE classes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    holder INTEGER NOT NULL,
    dept_id TEXT NOT NULL,
    xp INTEGER NOT NULL DEFAULT 0,
    credits INTEGER NOT NULL DEFAULT 0,
    at INTEGER NOT NULL
  );
  CREATE INDEX classes_holder_dept ON classes(holder, dept_id, at);
  `,
  `
  CREATE TABLE course_sessions (
    holder INTEGER NOT NULL,
    course_id TEXT NOT NULL,
    dept_id TEXT NOT NULL,
    day_key TEXT NOT NULL,
    xp INTEGER NOT NULL DEFAULT 0,
    at INTEGER NOT NULL,
    PRIMARY KEY (holder, course_id, day_key)
  );
  CREATE INDEX course_sessions_day ON course_sessions(holder, day_key);
  CREATE INDEX course_sessions_at ON course_sessions(holder, at);
  CREATE TABLE course_completions (
    holder INTEGER NOT NULL,
    course_id TEXT NOT NULL,
    dept_id TEXT NOT NULL,
    xp INTEGER NOT NULL DEFAULT 0,
    credits INTEGER NOT NULL DEFAULT 0,
    at INTEGER NOT NULL,
    PRIMARY KEY (holder, course_id)
  );
  `,
  `
  CREATE TABLE course_sessions_v3 (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    holder INTEGER NOT NULL,
    course_id TEXT NOT NULL,
    dept_id TEXT NOT NULL,
    day_key TEXT NOT NULL,
    xp INTEGER NOT NULL DEFAULT 0,
    at INTEGER NOT NULL
  );
  INSERT INTO course_sessions_v3 (holder, course_id, dept_id, day_key, xp, at)
    SELECT holder, course_id, dept_id, day_key, xp, at
    FROM course_sessions
    ORDER BY at ASC, holder ASC, course_id ASC, day_key ASC;
  DROP TABLE course_sessions;
  ALTER TABLE course_sessions_v3 RENAME TO course_sessions;
  CREATE INDEX course_sessions_holder_course ON course_sessions(holder, course_id, at);
  CREATE INDEX course_sessions_day ON course_sessions(holder, day_key);
  CREATE INDEX course_sessions_at ON course_sessions(holder, at);
  `,
];

// Thrown inside tx() when ECON's useInTx refuses a session, so anything written in that transaction rolls back.
class EconNeedsPass extends Error {}

const clampInt = (n, max) => (Number.isFinite(Number(n)) && Number(n) > 0 ? Math.min(max, Math.floor(Number(n))) : 0);

export function openYearStore({ env = process.env, file, now = Date.now, noDailyCap, credits120 } = {}) {
  const noDailyCapOn = noDailyCap != null ? !!noDailyCap : isNoDailyCapEnabled(env);
  const credits120On = credits120 != null ? !!credits120 : isCredits120Enabled(env);
  const catalogOpts = { credits120: credits120On };
  const catalogCourses = coursesForCatalog(catalogOpts);
  const maxCredits = credits120On ? MAX_CREDITS_120 : BASE_MAX_CREDITS;
  const dir = dataDir(env);
  const dbPath = file ?? join(dir, 'year.sqlite');
  if (dbPath !== ':memory:') {
    if (!file) ensureDataDir(dir);
    try { closeSync(openSync(dbPath, 'a', 0o600)); chmodSync(dbPath, 0o600); } catch {}
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA busy_timeout = 3000');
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

  const q = {};
  const P = (k, sql) => { q[k] = db.prepare(sql); };
  P('holder', 'SELECT * FROM holders WHERE id = ?');
  P('byPid', "SELECT * FROM holders WHERE kind = 'account' AND pid = ?");
  P('byToken', "SELECT * FROM holders WHERE kind = 'guest' AND token_hash = ?");
  P('insAccount', "INSERT INTO holders (kind, pid, created, last_seen) VALUES ('account', ?, ?, ?)");
  P('insGuest', "INSERT INTO holders (kind, token_hash, created, last_seen) VALUES ('guest', ?, ?, ?)");
  P('touch', 'UPDATE holders SET last_seen = ? WHERE id = ?');
  P('deedAdd', 'INSERT OR IGNORE INTO deeds (holder, deed_key, xp, credits, at) VALUES (?, ?, ?, ?, ?)');
  P('deedsAll', 'SELECT deed_key, xp, credits, at FROM deeds WHERE holder = ?');
  P('deedHas', 'SELECT 1 AS ok FROM deeds WHERE holder = ? AND deed_key = ?');
  P('deedXpSum', 'SELECT COALESCE(SUM(xp), 0) AS s FROM deeds WHERE holder = ?');
  P('classXpSum', 'SELECT COALESCE(SUM(xp), 0) AS s FROM classes WHERE holder = ?');
  P('classLast', 'SELECT MAX(at) AS last_at FROM classes WHERE holder = ? AND dept_id = ?');
  P('classAdd', 'INSERT INTO classes (holder, dept_id, xp, credits, at) VALUES (?, ?, ?, ?, ?)');
  P('classAll', 'SELECT dept_id, xp, credits, at FROM classes WHERE holder = ?');
  P('classCount', 'SELECT COUNT(*) AS n FROM classes WHERE holder = ?');
  P('sessAdd', 'INSERT INTO course_sessions (holder, course_id, dept_id, day_key, xp, at) VALUES (?, ?, ?, ?, ?, ?)');
  P('sessAll', 'SELECT id, course_id, dept_id, day_key, xp, at FROM course_sessions WHERE holder = ? ORDER BY at ASC, id ASC');
  P('sessCount', 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ?');
  P('sessForCourse', 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ? AND course_id = ?');
  P('sessOnDay', 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ? AND day_key = ?');
  P('sessHasDay', 'SELECT 1 AS ok FROM course_sessions WHERE holder = ? AND course_id = ? AND day_key = ?');
  P('sessLastAt', 'SELECT MAX(at) AS last_at FROM course_sessions WHERE holder = ?');
  P('sessXpSum', 'SELECT COALESCE(SUM(xp), 0) AS s FROM course_sessions WHERE holder = ?');
  P('compAdd', 'INSERT OR IGNORE INTO course_completions (holder, course_id, dept_id, xp, credits, at) VALUES (?, ?, ?, ?, ?, ?)');
  P('compAll', 'SELECT course_id, dept_id, xp, credits, at FROM course_completions WHERE holder = ? ORDER BY at ASC');
  P('compHas', 'SELECT 1 AS ok FROM course_completions WHERE holder = ? AND course_id = ?');
  P('compXpSum', 'SELECT COALESCE(SUM(xp), 0) AS s FROM course_completions WHERE holder = ?');
  P('addProgress', `UPDATE holders SET
    total_xp = MIN(${MAX_TOTAL_XP}, total_xp + ?),
    credits = MIN(${maxCredits}, credits + ?),
    metres = metres + ?,
    minutes = minutes + ?,
    last_seen = ?
    WHERE id = ? AND merged_into IS NULL`);
  P('setDept', 'UPDATE holders SET department = ?, last_seen = ? WHERE id = ? AND merged_into IS NULL');

  // Optional ECON hooks (server/econ). Every hook runs INSIDE the YEAR transaction that is already open: a hook must
  // never call tx() (BEGIN IMMEDIATE cannot nest) nor any store method that opens one (grantDeed, addFlow, ...).
  // A hook that throws rolls the whole YEAR transaction back. With no hooks set, YEAR behaves exactly as before.
  let econ = null;
  // Optional ECON transaction hooks (round 22, H1): beforeCommit() runs inside every tx() after its body, as its last
  // statement before COMMIT (a throw rolls the whole transaction back); afterRollback() runs after a ROLLBACK;
  // afterCommit() (round 23) runs after the COMMIT and never fails the transaction. With none set, tx() is exactly as
  // before.
  let txHooks = null;

  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    let r;
    try {
      r = fn();
      if (txHooks) txHooks.beforeCommit?.();
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      if (txHooks) { try { txHooks.afterRollback?.(); } catch {} }
      throw e;
    }
    if (txHooks) { try { txHooks.afterCommit?.(); } catch {} }
    return r;
  }

  /** tx() that maps an EconNeedsPass thrown inside it (after the rollback) to onRefused(). */
  function txRefusable(fn, onRefused) {
    try {
      return tx(fn);
    } catch (e) {
      if (e instanceof EconNeedsPass) return onRefused();
      throw e;
    }
  }

  /** True while ECON's book rule decides course completion (ECON attached and on: its booksReadInTx hook is set). */
  const booksRule = () => typeof econ?.booksReadInTx === 'function';
  /**
   * Books read that pass `courseId` under the books rule: ECON's optional booksToPass hook (FIRST_CLASS), else
   * BOOKS_PER_COURSE. A hook answer that is not a whole number in 1..BOOKS_PER_COURSE counts as BOOKS_PER_COURSE.
   */
  const booksToPassOf = (courseId) => {
    const n = typeof econ?.booksToPass === 'function' ? econ.booksToPass(courseId) : BOOKS_PER_COURSE;
    return Number.isInteger(n) && n >= 1 && n <= BOOKS_PER_COURSE ? n : BOOKS_PER_COURSE;
  };

  /**
   * Complete any courses that are now done. Must run inside tx(). Completion XP is clamped by payableXp(..., xpCap)
   * unless `capXp` is false (used when a merge has a declared side).
   * Done: the prerequisite is finished, and
   * - with ECON's book rule (booksRule): booksToPassOf(course) Skill Books read for the course (econ.booksReadInTx,
   *   BOOKS_PER_COURSE unless ECON's FIRST_CLASS hook lowers it for its one course); the
   *   campus quest is not needed;
   * - without it: the course's session count and its linked campus quest.
   */
  function checkCourseCompletionsInTx(holderId, at, { capXp = true, xpCap = MAX_UNDECLARED_XP } = {}) {
    const completed = [];
    const doneSet = new Set(q.compAll.all(holderId).map((r) => r.course_id));
    const byBooks = booksRule();
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const c of catalogCourses) {
        if (doneSet.has(c.id)) continue;
        if (c.prereq && !doneSet.has(c.prereq)) continue;
        if (byBooks) {
          if (!(Number(econ.booksReadInTx(holderId, c.id)) >= booksToPassOf(c.id))) continue;
        } else {
          const n = Number(q.sessForCourse.get(holderId, c.id)?.n || 0);
          if (n < c.sessionsRequired) continue;
          if (!q.deedHas.get(holderId, 'q:' + c.questId)) continue;
        }
        const xp = capXp ? payableXp(q.holder.get(holderId), c.completionXp, xpCap) : c.completionXp;
        const ins = q.compAdd.run(holderId, c.id, c.deptId, xp, c.credits, at);
        if (Number(ins.changes) === 1) {
          q.addProgress.run(xp, c.credits, 0, 0, at, holderId);
          econ?.onCourseCompletedInTx?.(holderId, c, at);
          doneSet.add(c.id);
          progressed = true;
          completed.push({
            courseId: c.id,
            deptId: c.deptId,
            ...(c.code ? { code: c.code } : {}),
            title: c.title,
            xp,
            credits: c.credits,
          });
        }
      }
    }
    return completed;
  }

  function buildState(row) {
    if (!row) return null;
    const totalXp = Number(row.total_xp || 0);
    const credits = Number(row.credits || 0);
    const lv = levelOfXp(totalXp);
    const standing = standingForCredits(credits);
    const department = validDepartmentId(row.department);
    const deeds = q.deedsAll.all(row.id);
    const buildings = [];
    const landmarks = [];
    const npcs = [];
    const quests = [];
    for (const d of deeds) {
      const k = d.deed_key;
      if (k.startsWith('b:')) buildings.push(k.slice(2));
      else if (k.startsWith('l:')) landmarks.push(k.slice(2));
      else if (k.startsWith('n:')) npcs.push(k.slice(2));
      else if (k.startsWith('q:')) quests.push(k.slice(2));
    }
    const todayKey = renoDayKey(now());
    const comps = q.compAll.all(row.id);
    const coursesCompleted = comps.map((r) => r.course_id);
    const compSet = new Set(coursesCompleted);
    const allSess = q.sessAll.all(row.id);
    const courseSessions = {};
    let todaySessions = 0;
    for (const s of allSess) {
      if (s.day_key === todayKey) todaySessions++;
      if (compSet.has(s.course_id)) continue;
      const entry = courseSessions[s.course_id] || { count: 0, lastDay: null };
      entry.count++;
      if (!entry.lastDay || s.day_key > entry.lastDay) entry.lastDay = s.day_key;
      courseSessions[s.course_id] = entry;
    }
    const classesCount = Number(q.classCount.get(row.id)?.n || 0) + allSess.length;
    const lastSessionAt = allSess.length ? Number(allSess[allSess.length - 1].at || 0) : 0;
    return {
      holderId: row.id,
      kind: row.kind,
      level: lv.level,
      xp: lv.xp,
      xpToNext: lv.xpToNext,
      totalXp,
      credits,
      standing: standing.id,
      department,
      needsDeclaration: lv.level >= DECLARE_MIN_LEVEL && !department,
      discovered: { buildings: buildings.length, landmarks: landmarks.length, npcs: npcs.length },
      questsDone: quests,
      coursesCompleted,
      courseSessions,
      todayKey,
      todaySessions,
      maxDailySessions: noDailyCapOn ? null : MAX_DAILY_SESSIONS,
      noDailyCap: noDailyCapOn,
      credits120: credits120On,
      coursesTotal: catalogCourses.length,
      lastSessionAt,
      classesCount,
      metres: Math.round(Number(row.metres || 0)),
      minutes: Number(row.minutes || 0),
    };
  }

  const store = {
    db,
    path: dbPath,
    noDailyCap: noDailyCapOn,
    credits120: credits120On,
    tx,

    /** Register (or clear with null) the optional ECON in-transaction hooks; see the comment above tx(). */
    setEconHooks(hooks) {
      econ = hooks && typeof hooks === 'object' ? hooks : null;
    },

    /**
     * Register (or clear with null) ECON's transaction hooks (round 22, H1; see tx()): { beforeCommit, afterRollback,
     * afterCommit }.
     * Returns a function that clears them only while they are still the registered ones.
     */
    setTxHooks(hooks) {
      const h = hooks && typeof hooks === 'object' ? hooks : null;
      txHooks = h;
      return () => { if (txHooks === h) txHooks = null; };
    },

    /** True while transaction hooks are registered (an attached ECON's); the admin CLI leaves such a store alone. */
    hasTxHooks() { return txHooks !== null; },

    /** holders.created (ms) for any holder row, or null when the row does not exist. */
    holderCreatedAt(holderId) {
      const row = q.holder.get(holderId);
      return row ? Number(row.created) : null;
    },

    account(pid) {
      return tx(() => {
        const t = now();
        let row = q.byPid.get(pid);
        if (!row) {
          q.insAccount.run(pid, t, t);
          row = q.byPid.get(pid);
        } else {
          q.touch.run(t, row.id);
        }
        return row;
      });
    },

    guest(tokenHash) {
      const row = q.byToken.get(tokenHash);
      if (!row) return null;
      if (row.merged_into != null) return { retired: true, mergedInto: row.merged_into };
      q.touch.run(now(), row.id);
      return row;
    },

    createGuest(tokenHash) {
      return tx(() => {
        const t = now();
        q.insGuest.run(tokenHash, t, t);
        return q.byToken.get(tokenHash);
      });
    },

    stateOf(holderId) {
      const row = q.holder.get(holderId);
      if (!row || row.merged_into != null) return null;
      return buildState(row);
    },

    hasDeed(holderId, deedKey) {
      return !!q.deedHas.get(holderId, deedKey);
    },

    knownDeeds(holderId) {
      const set = new Set();
      for (const r of q.deedsAll.all(holderId)) set.add(r.deed_key);
      return set;
    },

    /**
     * Grant a unique one-time deed atomically. Never double-counts across tabs or retries.
     * `completeCourses: true` (place quests) also completes any course the deed unlocks in the SAME transaction, so a
     * failing completion (e.g. a throwing ECON hook) rolls the deed back and the quest can be claimed again.
     */
    grantDeed(holderId, deedKey, xp = 0, credits = 0, at = now(), { completeCourses = false } = {}) {
      if (typeof deedKey !== 'string' || !deedKey || deedKey.length > MAX_DEED_KEY) {
        return { granted: false, state: null };
      }
      const dxp = clampInt(xp, 5000);
      const dcr = clampInt(credits, maxCredits);
      return tx(() => {
        const row = q.holder.get(holderId);
        if (!row || row.merged_into != null) return { granted: false, retired: true, state: null };
        const pxp = payableXp(row, dxp);
        const res = q.deedAdd.run(holderId, deedKey, pxp, dcr, at);
        if (Number(res.changes) !== 1) return { granted: false, state: null };
        q.addProgress.run(pxp, dcr, 0, 0, at, holderId);
        // First-10-min starter: ECON pays its one-time Wolf Bucks for a NevadaFIT deed written now, in this transaction
        // (a throw rolls the deed back). `silver` is on the result only when something was paid.
        const questSilver = deedKey === NEVADAFIT_DEED_KEY
          ? Math.max(0, Number(econ?.onQuestDeedInTx?.(holderId, deedKey, at)?.silver) || 0) : 0;
        const paid = questSilver > 0 ? { silver: questSilver } : {};
        if (completeCourses) {
          const completedCourses = checkCourseCompletionsInTx(holderId, at);
          return { granted: true, xp: pxp, credits: dcr, capped: pxp < dxp, ...paid, completedCourses, state: buildState(q.holder.get(holderId)) };
        }
        return { granted: true, xp: pxp, credits: dcr, capped: pxp < dxp, ...paid, state: buildState(q.holder.get(holderId)) };
      });
    },

    /**
     * grantDeed for a caller that already holds this store's transaction (ECON's paid task claim: the deed commits or
     * rolls back with the claim). The same rules as grantDeed (key check, clamps, payable XP, once per key, a retired
     * holder refused), but no tx() of its own and no course completion. Throws outside a transaction.
     */
    grantDeedInTx(holderId, deedKey, xp = 0, credits = 0, at = now()) {
      if (!db.isTransaction) throw new Error('year.grantDeedInTx must run inside a transaction');
      if (typeof deedKey !== 'string' || !deedKey || deedKey.length > MAX_DEED_KEY) {
        return { granted: false, state: null };
      }
      const dxp = clampInt(xp, 5000);
      const dcr = clampInt(credits, maxCredits);
      const row = q.holder.get(holderId);
      if (!row || row.merged_into != null) return { granted: false, retired: true, state: null };
      const pxp = payableXp(row, dxp);
      const res = q.deedAdd.run(holderId, deedKey, pxp, dcr, at);
      if (Number(res.changes) !== 1) return { granted: false, state: null };
      q.addProgress.run(pxp, dcr, 0, 0, at, holderId);
      return { granted: true, xp: pxp, credits: dcr, capped: pxp < dxp, state: buildState(q.holder.get(holderId)) };
    },

    /** Add server-measured walking/active-minute flow XP (never credits). */
    addFlow(holderId, { xp = 0, metres = 0, minutes = 0, at = now() } = {}) {
      const dxp = clampInt(xp, 500);
      const dm = Number.isFinite(Number(metres)) && Number(metres) > 0 ? Math.min(5000, Number(metres)) : 0;
      const dmin = clampInt(minutes, 60);
      if (!dxp && !dm && !dmin) return { changed: false, state: store.stateOf(holderId) };
      return tx(() => {
        const row = q.holder.get(holderId);
        if (!row || row.merged_into != null) return { changed: false, retired: true, state: null };
        const pxp = payableXp(row, dxp);
        q.addProgress.run(pxp, 0, dm, dmin, at, holderId);
        return { changed: true, xp: pxp, capped: pxp < dxp, state: buildState(q.holder.get(holderId)) };
      });
    },

    /** Check whether a holder can start a course session at deptId right now (returns next course or block code). */
    canStartSession(holderId, deptId, cooldownMs, at = now()) {
      const dept = validDepartmentId(deptId);
      if (!dept) return { ok: false, code: 'invalid_department' };
      const row = q.holder.get(holderId);
      if (!row || row.merged_into != null) return { ok: false, code: 'retired' };
      const dayKey = renoDayKey(at);
      const list = coursesForDepartment(dept, catalogOpts);
      const doneSet = new Set(q.compAll.all(holderId).map((r) => r.course_id));
      let preferredCourseId = null;
      if (typeof econ?.enrolledCourseForDept === 'function') {
        try { preferredCourseId = econ.enrolledCourseForDept(holderId, dept) || null; } catch { preferredCourseId = null; }
      }
      const next = selectNextDepartmentCourse(
        list,
        doneSet,
        (cid) => Number(q.sessForCourse.get(holderId, cid)?.n || 0),
        preferredCourseId,
      );
      if (!next) return { ok: false, code: 'dept_courses_complete', deptId: dept };
      if (next.prereq && !doneSet.has(next.prereq)) {
        return { ok: false, code: 'prereq_required', deptId: dept, courseId: next.id, prereq: next.prereq };
      }
      const sessionsDone = Number(q.sessForCourse.get(holderId, next.id)?.n || 0);
      if (sessionsDone >= next.sessionsRequired) {
        // With the book rule the lessons of this course are used up; reading its books finishes it (no quest needed).
        if (booksRule()) return { ok: false, code: 'lessons_done', deptId: dept, courseId: next.id };
        return { ok: false, code: 'needs_course_quest', deptId: dept, courseId: next.id, questId: next.questId };
      }
      const todaySessions = Number(q.sessOnDay.get(holderId, dayKey)?.n || 0);
      if (!noDailyCapOn) {
        if (q.sessHasDay.get(holderId, next.id, dayKey)) {
          return { ok: false, code: 'course_done_today', deptId: dept, courseId: next.id, dayKey };
        }
        if (todaySessions >= MAX_DAILY_SESSIONS) {
          return { ok: false, code: 'daily_session_limit', deptId: dept, todaySessions, maxDailySessions: MAX_DAILY_SESSIONS, dayKey };
        }
      }
      const cd = Math.max(0, Number(cooldownMs) || 0);
      if (cd > 0) {
        const last = q.sessLastAt.get(holderId);
        if (last?.last_at != null && at - Number(last.last_at) < cd) {
          return { ok: false, code: 'cooldown', deptId: dept, retryMs: cd - (at - Number(last.last_at)) };
        }
      }
      return { ok: true, course: next, dayKey, sessionsDone, todaySessions };
    },

    /**
     * Atomically record one session for a course (awards small session XP, 0 credits).
     * When NO_DAILY_CAP is off, enforces 1 session/course/Reno day and max MAX_DAILY_SESSIONS/Reno day; when on,
     * removes daily/distinct-day caps while still enforcing prereqs, sessionsRequired, non-repeatability, and cooldown.
     * Automatically completes the course (+3 credits, +60 XP ONCE) if sessionsRequired AND linked quest are both met.
     */
    recordCourseSession(holderId, courseId, cooldownMs, at = now()) {
      const course = courseById(courseId, catalogOpts);
      if (!course) return { ok: false, code: 'invalid_course' };
      const cd = Math.max(0, Number(cooldownMs) || 0);
      const dayKey = renoDayKey(at);
      return txRefusable(() => {
        const row = q.holder.get(holderId);
        if (!row || row.merged_into != null) return { ok: false, code: 'retired' };
        if (q.compHas.get(holderId, course.id)) {
          return { ok: false, code: 'course_already_completed', courseId: course.id };
        }
        if (course.prereq && !q.compHas.get(holderId, course.prereq)) {
          return { ok: false, code: 'prereq_required', courseId: course.id, prereq: course.prereq };
        }
        const curCount = Number(q.sessForCourse.get(holderId, course.id)?.n || 0);
        if (curCount >= course.sessionsRequired) {
          if (booksRule()) return { ok: false, code: 'lessons_done', deptId: course.deptId, courseId: course.id };
          return { ok: false, code: 'needs_course_quest', courseId: course.id, questId: course.questId };
        }
        if (!noDailyCapOn) {
          if (q.sessHasDay.get(holderId, course.id, dayKey)) {
            return { ok: false, code: 'course_done_today', courseId: course.id, dayKey };
          }
          const todayCount = Number(q.sessOnDay.get(holderId, dayKey)?.n || 0);
          if (todayCount >= MAX_DAILY_SESSIONS) {
            return { ok: false, code: 'daily_session_limit', todaySessions: todayCount, maxDailySessions: MAX_DAILY_SESSIONS, dayKey };
          }
        }
        if (cd > 0) {
          const last = q.sessLastAt.get(holderId);
          if (last?.last_at != null && at - Number(last.last_at) < cd) {
            return { ok: false, code: 'cooldown', retryMs: cd - (at - Number(last.last_at)) };
          }
        }
        // ECON book gate: uses a pass inside this transaction. A falsy return refuses the session with needs_pass and
        // rolls the transaction back (a hook write made before returning false is undone too); a throw rolls back too.
        if (econ?.useInTx && !econ.useInTx(holderId, course, at)) throw new EconNeedsPass('needs_pass');
        const sessionXp = payableXp(row, course.sessionXp);
        const ins = q.sessAdd.run(holderId, course.id, course.deptId, dayKey, sessionXp, at);
        if (Number(ins.changes) !== 1) {
          return { ok: false, code: 'internal', courseId: course.id, dayKey };
        }
        q.addProgress.run(sessionXp, 0, 0, 0, at, holderId);
        const completedCourses = checkCourseCompletionsInTx(holderId, at);
        return {
          ok: true,
          sessionId: Number(ins.lastInsertRowid),
          courseId: course.id,
          deptId: course.deptId,
          title: course.title,
          dayKey,
          sessionXp,
          sessionsDone: curCount + 1,
          sessionsRequired: course.sessionsRequired,
          questDone: !!q.deedHas.get(holderId, 'q:' + course.questId),
          completedCourses,
          state: buildState(q.holder.get(holderId)),
        };
      }, () => ({ ok: false, code: 'needs_pass', courseId: course.id, deptId: course.deptId }));
    },

    /**
     * Course completion for a caller that already holds this store's transaction (ECON's book read, its launch pass):
     * completes every course that is now done (checkCourseCompletionsInTx) for a live holder. Throws outside a
     * transaction. -> the completed courses (empty for a retired or missing holder)
     */
    completeCoursesInTx(holderId, at = now()) {
      if (!db.isTransaction) throw new Error('year.completeCoursesInTx must run inside a transaction');
      const row = q.holder.get(holderId);
      if (!row || row.merged_into != null) return [];
      return checkCourseCompletionsInTx(holderId, at);
    },

    /** Check and atomically complete any courses newly unlocked by completing a linked campus quest. */
    checkCourseCompletions(holderId, at = now()) {
      return tx(() => {
        const row = q.holder.get(holderId);
        if (!row || row.merged_into != null) return { completedCourses: [], state: null };
        const completedCourses = checkCourseCompletionsInTx(holderId, at);
        return { completedCourses, state: buildState(q.holder.get(holderId)) };
      });
    },

    /** Declare or switch department at Level >= minLevel. Never wipes XP, credits, deeds, or courses. */
    declareDepartment(holderId, deptId, minLevel = DECLARE_MIN_LEVEL, at = now()) {
      const dept = validDepartmentId(deptId);
      if (!dept) return { ok: false, code: 'invalid_department' };
      return tx(() => {
        const row = q.holder.get(holderId);
        if (!row || row.merged_into != null) return { ok: false, code: 'retired' };
        const lv = levelOfXp(Number(row.total_xp || 0)).level;
        if (lv < minLevel) return { ok: false, code: 'level_required', level: lv, need: minLevel };
        const prev = validDepartmentId(row.department);
        q.setDept.run(dept, at, holderId);
        // ECON hears each real change once: the first declaration and a switch to another major (not a re-declare).
        if (prev !== dept) econ?.onDeclaredInTx?.(holderId, dept, { first: !prev, prev }, at);
        return { ok: true, changed: prev !== dept, prev, deptId: dept, state: buildState(q.holder.get(holderId)) };
      });
    },

    /** Atomic idempotent merge of a guest holder into a signed-in account holder (enforcing daily & course caps). */
    mergeGuestToAccount(guestId, accountId, at = now()) {
      return tx(() => {
        const acct = q.holder.get(accountId);
        if (!acct || acct.kind !== 'account') return { merged: false };
        const r = db.prepare("UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ? AND kind = 'guest' AND merged_into IS NULL")
          .run(accountId, at, guestId);
        if (Number(r.changes) !== 1) return { merged: false };

        const guest = q.holder.get(guestId);
        const guestDeeds = q.deedsAll.all(guestId);
        const guestClasses = q.classAll.all(guestId);
        const guestSessions = q.sessAll.all(guestId);
        const guestDeedXpTotal = Number(q.deedXpSum.get(guestId)?.s || 0);
        const guestClassXpTotal = Number(q.classXpSum.get(guestId)?.s || 0);
        const guestSessXpTotal = Number(q.sessXpSum.get(guestId)?.s || 0);
        const guestCompXpTotal = Number(q.compXpSum.get(guestId)?.s || 0);
        const guestFlowXp = Math.max(
          0,
          Number(guest.total_xp || 0) - guestDeedXpTotal - guestClassXpTotal - guestSessXpTotal - guestCompXpTotal,
        );

        const eitherDeclared = !!(validDepartmentId(acct.department) || validDepartmentId(guest.department));
        const acctXp = Number(acct.total_xp || 0);
        const guestXp = Number(guest.total_xp || 0);
        const undeclaredCeil = Math.max(acctXp, guestXp, MAX_UNDECLARED_XP);
        const clampUndeclared = () => {
          if (!eitherDeclared) {
            db.prepare('UPDATE holders SET total_xp = MIN(total_xp, ?) WHERE id = ?').run(undeclaredCeil, accountId);
          }
        };

        let addXp = guestFlowXp;
        let addCredits = 0;
        for (const d of guestDeeds) {
          const ins = q.deedAdd.run(accountId, d.deed_key, Number(d.xp || 0), Number(d.credits || 0), Number(d.at || at));
          if (Number(ins.changes) === 1) {
            addXp += Number(d.xp || 0);
            addCredits += Number(d.credits || 0);
          }
        }
        for (const c of guestClasses) {
          q.classAdd.run(accountId, c.dept_id, Number(c.xp || 0), Number(c.credits || 0), Number(c.at || at));
          addXp += Number(c.xp || 0);
          addCredits += Number(c.credits || 0);
        }
        q.addProgress.run(addXp, addCredits, Number(guest.metres || 0), Number(guest.minutes || 0), at, accountId);
        clampUndeclared();

        // Award any courses already unlocked by merged deeds before merging sessions (using live post-clamp total_xp and
        // undeclaredCeil so legacy banked guest completion XP is never lost and course_completions.xp matches total_xp)
        const compOpts = { capXp: !eitherDeclared, xpCap: undeclaredCeil };
        const completedCourses = checkCourseCompletionsInTx(accountId, at, compOpts);
        // Merge course sessions respecting prereqs, per-course & non-repeatability caps (plus daily caps when NO_DAILY_CAP is off)
        for (const s of guestSessions) {
          const course = courseById(s.course_id, catalogOpts);
          if (!course) continue;
          if (q.compHas.get(accountId, s.course_id)) continue;
          if (course.prereq && !q.compHas.get(accountId, course.prereq)) continue;
          const curForCourse = Number(q.sessForCourse.get(accountId, s.course_id)?.n || 0);
          if (curForCourse >= course.sessionsRequired) continue;
          if (!noDailyCapOn) {
            if (q.sessHasDay.get(accountId, s.course_id, s.day_key)) continue;
            const curOnDay = Number(q.sessOnDay.get(accountId, s.day_key)?.n || 0);
            if (curOnDay >= MAX_DAILY_SESSIONS) continue;
          }
          const ins = q.sessAdd.run(accountId, s.course_id, s.dept_id, s.day_key, Number(s.xp || 0), Number(s.at || at));
          if (Number(ins.changes) === 1) {
            q.addProgress.run(Number(s.xp || 0), 0, 0, 0, at, accountId);
            clampUndeclared();
            if (curForCourse + 1 >= course.sessionsRequired) {
              completedCourses.push(...checkCourseCompletionsInTx(accountId, at, compOpts));
            }
          }
        }

        // Award any remaining courses newly completed by the merged sessions + deeds (once per course, never doubled)
        completedCourses.push(...checkCourseCompletionsInTx(accountId, at, compOpts));
        clampUndeclared();

        if (!validDepartmentId(acct.department) && validDepartmentId(guest.department)) {
          const mergedRow = q.holder.get(accountId);
          if (levelOfXp(Number(mergedRow.total_xp || 0)).level >= DECLARE_MIN_LEVEL) {
            q.setDept.run(guest.department, at, accountId);
          }
        }

        // With ECON's book rule the guest's books read arrive in mergeInTx: ECON calls completeNow once they are in,
        // before the guest's enrolments move (a course they complete frees its enrolment), and again here after it.
        const completeNow = () => {
          const done = booksRule() ? checkCourseCompletionsInTx(accountId, at, compOpts) : [];
          completedCourses.push(...done);
          clampUndeclared();
          return done;
        };
        econ?.mergeInTx?.(guestId, accountId, at, completeNow);
        completeNow();

        db.prepare('DELETE FROM deeds WHERE holder = ?').run(guestId);
        db.prepare('DELETE FROM classes WHERE holder = ?').run(guestId);
        db.prepare('DELETE FROM course_sessions WHERE holder = ?').run(guestId);
        db.prepare('DELETE FROM course_completions WHERE holder = ?').run(guestId);
        db.prepare('UPDATE holders SET total_xp = 0, credits = 0, metres = 0, minutes = 0, department = NULL WHERE id = ?').run(guestId);
        return { merged: true, completedCourses, state: buildState(q.holder.get(accountId)) };
      });
    },

    /** Account deletion hook (matches server/hunt forgetAccount). */
    forgetAccount(pid) {
      if (typeof pid !== 'string' || !pid) return false;
      return tx(() => {
        const acct = q.byPid.get(pid);
        if (!acct) return false;
        const mergedGuests = db.prepare('SELECT id FROM holders WHERE merged_into = ?').all(acct.id);
        for (const g of mergedGuests) {
          econ?.forgetInTx?.(g.id);
          db.prepare('DELETE FROM deeds WHERE holder = ?').run(g.id);
          db.prepare('DELETE FROM classes WHERE holder = ?').run(g.id);
          db.prepare('DELETE FROM course_sessions WHERE holder = ?').run(g.id);
          db.prepare('DELETE FROM course_completions WHERE holder = ?').run(g.id);
          db.prepare('DELETE FROM holders WHERE id = ?').run(g.id);
        }
        econ?.forgetInTx?.(acct.id);
        db.prepare('DELETE FROM deeds WHERE holder = ?').run(acct.id);
        db.prepare('DELETE FROM classes WHERE holder = ?').run(acct.id);
        db.prepare('DELETE FROM course_sessions WHERE holder = ?').run(acct.id);
        db.prepare('DELETE FROM course_completions WHERE holder = ?').run(acct.id);
        db.prepare('DELETE FROM holders WHERE id = ?').run(acct.id);
        return true;
      });
    },

    pruneGuests(cutoffMs = now() - GUEST_TTL_MS) {
      return tx(() => {
        const stale = db.prepare("SELECT id FROM holders WHERE kind = 'guest' AND merged_into IS NULL AND last_seen < ?").all(cutoffMs);
        for (const g of stale) {
          econ?.forgetInTx?.(g.id);
          db.prepare('DELETE FROM deeds WHERE holder = ?').run(g.id);
          db.prepare('DELETE FROM classes WHERE holder = ?').run(g.id);
          db.prepare('DELETE FROM course_sessions WHERE holder = ?').run(g.id);
          db.prepare('DELETE FROM course_completions WHERE holder = ?').run(g.id);
          db.prepare('DELETE FROM holders WHERE id = ?').run(g.id);
        }
        return stale.length;
      });
    },

    close() {
      // Round 23 (Neon r22): ECON's transaction hooks go with the store.
      txHooks = null;
      try { db.close(); } catch {}
    },
  };

  return store;
}
