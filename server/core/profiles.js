// Signed-in account character profiles (DATA_DIR/profiles.sqlite; node:sqlite).
// Stores each signed-in account's first/current validated display name and avatar look (including body)
// so returning visits restore the player's character across browsers/devices without touching server/chat/**.
// Ambient bots never touch this store. WAL mode, 0600 file permissions, versioned migrations.
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, closeSync, existsSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { validLook, normalizePlayerLook } from '../../shared/protocol.js';
import { dataDir, ensureDataDir, PID_RE } from '../chat/store.js';
import { isLegacyGuestName, isValidDisplayName, validName, validateCustomName } from './names.js';

const MIGRATIONS = [
  `
  CREATE TABLE profiles (
    pid TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    look TEXT NOT NULL,
    created INTEGER NOT NULL,
    updated INTEGER NOT NULL
  );
  `,
];

export function openProfileStore({ env = process.env, file, now = Date.now } = {}) {
  const dir = dataDir(env);
  const dbPath = file ?? join(dir, 'profiles.sqlite');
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
      db.exec('ROLLBACK');
      throw e;
    }
  }
  if (dbPath !== ':memory:') {
    for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
      try { if (existsSync(f)) chmodSync(f, 0o600); } catch {}
    }
  }

  const q = {
    get: db.prepare('SELECT pid, name, look, created, updated FROM profiles WHERE pid = ?'),
    upsert: db.prepare(`INSERT INTO profiles (pid, name, look, created, updated) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(pid) DO UPDATE SET name = excluded.name, look = excluded.look, updated = excluded.updated`),
    updateLook: db.prepare('UPDATE profiles SET look = ?, updated = ? WHERE pid = ?'),
    updateName: db.prepare('UPDATE profiles SET name = ?, updated = ? WHERE pid = ?'),
    updateNameIf: db.prepare('UPDATE profiles SET name = ?, updated = ? WHERE pid = ? AND name = ?'),
    listAll: db.prepare('SELECT pid, name, look FROM profiles'),
    forget: db.prepare('DELETE FROM profiles WHERE pid = ?'),
  };

  function validPid(pid) {
    return typeof pid === 'string' && PID_RE.test(pid);
  }
  function normalizeDisplayName(name) {
    if (validName(name)) return name;
    const c = validateCustomName(name);
    return c.ok ? c.name : null;
  }

  return {
    path: dbPath,
    get(pid) {
      if (!validPid(pid)) return null;
      const row = q.get.get(pid);
      if (!row) return null;
      let look = null;
      try { look = normalizePlayerLook(JSON.parse(row.look), { allowUnrOutfit: true }); } catch { look = null; }
      if (!look || !isValidDisplayName(row.name)) return null;
      return { pid: row.pid, name: row.name, look, created: row.created, updated: row.updated };
    },
    save(pid, data) {
      if (!validPid(pid) || !data || typeof data !== 'object') return null;
      const cleanName = normalizeDisplayName(data.name);
      const lk = normalizePlayerLook(data.look, { allowUnrOutfit: true });
      if (!lk || !cleanName) return null;
      const t = now();
      q.upsert.run(pid, cleanName, JSON.stringify(lk), t, t);
      return this.get(pid);
    },
    updateLook(pid, look) {
      if (!validPid(pid)) return false;
      const lk = normalizePlayerLook(look, { allowUnrOutfit: true });
      if (!lk) return false;
      return Number(q.updateLook.run(JSON.stringify(lk), now(), pid).changes) > 0;
    },
    updateName(pid, name) {
      const cleanName = normalizeDisplayName(name);
      if (!validPid(pid) || !cleanName) return false;
      return Number(q.updateName.run(cleanName, now(), pid).changes) > 0;
    },
    forget(pid) {
      if (!validPid(pid)) return false;
      return Number(q.forget.run(pid).changes) > 0;
    },
    /** Read all stored profiles with valid looks (used by NAMES_MIGRATE=1 to match gender and detect legacy handles). */
    list() {
      const out = [];
      for (const row of q.listAll.all()) {
        if (!validPid(row.pid)) continue;
        let look = null;
        try { look = validLook(JSON.parse(row.look)); } catch { look = null; }
        out.push({ pid: row.pid, name: row.name, look });
      }
      return out;
    },
    /** Atomically rename profile rows whose stored name still matches `oldName` AND `isLegacyGuestName`. */
    migrateLegacyNames(updates) {
      if (!Array.isArray(updates) || updates.length === 0) return 0;
      let count = 0;
      const t = now();
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const u of updates) {
          if (!u || !validPid(u.pid) || !isLegacyGuestName(u.oldName)) continue;
          const cleanNew = normalizeDisplayName(u.newName);
          if (!cleanNew || isLegacyGuestName(cleanNew)) continue;
          if (Number(q.updateNameIf.run(cleanNew, t, u.pid, u.oldName).changes) > 0) count++;
        }
        db.exec('COMMIT');
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch {}
        throw e;
      }
      return count;
    },
    /**
     * Reconcile profiles against chat.sqlite (startup & hourly purge, mirroring hunt/store.js):
     * forgets every pid audited as deleted (or carrying a soft-deleted account mark) whose status
     * is no longer 'live'. Never deletes by absence alone (safe if chat.sqlite is restored from an older copy).
     */
    reconcileWithChat(cs) {
      if (!cs || typeof cs.accountStatus !== 'function') return { forgotten: [] };
      const cand = new Set();
      if (typeof cs.deletedPids === 'function') {
        for (const d of cs.deletedPids(0)) if (d && typeof d.pid === 'string') cand.add(d.pid);
      }
      for (const r of db.prepare('SELECT pid FROM profiles').all()) {
        if (typeof r.pid !== 'string') continue;
        const row = cs.q?.accByPid?.get?.(r.pid);
        if (row && row.deleted) cand.add(r.pid);
      }
      const forgotten = [];
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const pid of cand) {
          if (!validPid(pid)) continue;
          if (cs.accountStatus(pid) === 'live') continue;
          if (Number(q.forget.run(pid).changes) > 0) forgotten.push(pid);
        }
        db.exec('COMMIT');
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch {}
        throw e;
      }
      return { forgotten };
    },
    close() {
      try { db.close(); } catch {}
    },
  };
}
