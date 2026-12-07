// One-time, idempotent boot migration for pre-#344 signed-in accounts still carrying legacy
// "<Adjective> <Animal> <10..99>" handles (switch: NAMES_MIGRATE=1, default OFF).
//
// Invariants:
// - Renames ONLY live accounts (`deleted IS NULL`) whose stored name EXACTLY matches the legacy
//   generator pattern (`isLegacyGuestName`: case-sensitive old adjective list + old animal list + 10..99).
// - Never touches player-typed/custom names, non-exact strings, or soft-deleted account marks.
// - Gender-matches the replacement via `bodyGender(profile.look)` whenever a profile exists in
//   `profiles.sqlite` (read-only if no legacy profile rows exist; never creates `profiles.sqlite`).
// - Preserves uniqueness across all live accounts and saved profiles; updates are atomic per DB.
// - Returns counts only; callers log counts only (never names, pids, or e-mail hashes).
import { randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { bodyGender } from '../../shared/bodies.js';
import { studentName, allStudentNames } from '../../shared/student-names.js';
import { bool } from '../core/config.js';
import { isLegacyGuestName } from '../core/names.js';
import { openProfileStore } from '../core/profiles.js';

const cryptoRand = () => randomInt(0, 2 ** 32) / 2 ** 32;

export function isNamesMigrateEnabled(env = process.env) {
  return bool(env?.NAMES_MIGRATE, false);
}

function pickUniqueName(usedLower, gender, rand) {
  const g = gender === 'f' || gender === 'm' ? gender : null;
  for (let i = 0; i < 64; i++) {
    const cand = studentName(rand, g);
    if (!usedLower.has(cand.toLowerCase())) return cand;
  }
  for (const cand of allStudentNames(g)) {
    if (!usedLower.has(cand.toLowerCase())) return cand;
  }
  if (g) {
    for (const cand of allStudentNames(null)) {
      if (!usedLower.has(cand.toLowerCase())) return cand;
    }
  }
  return studentName(rand, g);
}

/**
 * Migrate exact legacy animal-handle account names in `chat.sqlite` (and any exact-legacy rows in
 * `profiles.sqlite` if present) to unique, gender-matched realistic student names.
 *
 * Returns `{ scanned, migrated, profilesMigrated, skipped }` (counts only, no PII or names).
 */
export function migrateLegacyAccountNames({ chatStore, profilesStore = null, profilesFile = null, rand = cryptoRand } = {}) {
  if (!chatStore?.db) return { scanned: 0, migrated: 0, profilesMigrated: 0, skipped: 0 };

  let profiles = profilesStore || null;
  let ownProfiles = false;
  if (!profiles && typeof profilesFile === 'string' && profilesFile && profilesFile !== ':memory:' && existsSync(profilesFile)) {
    profiles = openProfileStore({ file: profilesFile });
    ownProfiles = true;
  }

  try {
    // Snapshot profiles before locking chat.sqlite so we never hold two SQLite write locks at once.
    const genderByPid = new Map();
    const legacyProfiles = new Map(); // pid -> exact legacy profile name
    const profileUsedLower = new Set();
    if (profiles && typeof profiles.list === 'function') {
      for (const p of profiles.list()) {
        const g = bodyGender(p.look);
        if (g) genderByPid.set(p.pid, g);
        if (isLegacyGuestName(p.name)) legacyProfiles.set(p.pid, p.name);
        else if (typeof p.name === 'string' && p.name) profileUsedLower.add(p.name.toLowerCase());
      }
    }

    const db = chatStore.db;
    const updAccount = db.prepare('UPDATE accounts SET name = ? WHERE pid = ? AND deleted IS NULL AND name = ?');
    const liveAccountsByPid = new Map();
    let scanned = 0;
    let migrated = 0;
    let skipped = 0;

    db.exec('BEGIN IMMEDIATE');
    try {
      const rows = db.prepare('SELECT pid, name FROM accounts WHERE deleted IS NULL ORDER BY created ASC, pid ASC').all();
      scanned = rows.length;
      const usedLower = new Set(profileUsedLower);
      const targets = [];
      for (const r of rows) {
        if (typeof r.name === 'string' && r.name) usedLower.add(r.name.toLowerCase());
        if (isLegacyGuestName(r.name)) targets.push(r);
        else {
          skipped++;
          liveAccountsByPid.set(r.pid, r.name);
        }
      }

      for (const r of targets) {
        const g = genderByPid.get(r.pid) || null;
        const nextName = pickUniqueName(usedLower, g, rand);
        const info = updAccount.run(nextName, r.pid, r.name);
        if (Number(info.changes) > 0) {
          usedLower.add(nextName.toLowerCase());
          migrated++;
          liveAccountsByPid.set(r.pid, nextName);
        } else {
          skipped++;
        }
      }

      if (migrated > 0 && typeof chatStore.audit === 'function') {
        chatStore.audit('system', 'names_migrate', { migrated });
      }
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }

    // Sync any profiles rows whose stored name was ALSO an exact legacy handle (including crash-recovery
    // where chat.sqlite already committed on an earlier boot). Never touches typed/custom profile names.
    let profilesMigrated = 0;
    if (profiles && legacyProfiles.size > 0 && typeof profiles.migrateLegacyNames === 'function') {
      const updates = [];
      for (const [pid, oldName] of legacyProfiles) {
        const acctName = liveAccountsByPid.get(pid);
        if (acctName && !isLegacyGuestName(acctName)) {
          updates.push({ pid, oldName, newName: acctName });
        }
      }
      if (updates.length > 0) {
        profilesMigrated = profiles.migrateLegacyNames(updates);
      }
    }

    return { scanned, migrated, profilesMigrated, skipped };
  } finally {
    if (ownProfiles) profiles?.close?.();
  }
}
