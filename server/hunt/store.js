// The hunt's own SQLite file (DATA_DIR/hunt.sqlite; node:sqlite): holders (accounts and guest bags), what each holds,
// which spots each has taken and when, the pickup log and the season scores. WAL, 0600, versioned migrations.
// Ambient players never reach this file: nothing in server/hunt writes for them (enforced by hunt.test.js).
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, existsSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir, ensureDataDir } from '../chat/store.js';
import { huntEligibility } from './eligibility.js';

export const GUEST_TTL_MS = 60 * 86400000; // a guest bag unused for 60 days is deleted
export const FOUND_MAX = 200;
// every table whose rows belong to a holder (the `holder` column): what forgetting an account deletes
export const HOLDER_TABLES = ['items', 'pieces', 'sets_done', 'unlocks', 'taken', 'finds', 'pickups', 'scores'];

const MIGRATIONS = [
  // 1: first version
  `
  CREATE TABLE holders (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL CHECK (kind IN ('account', 'guest')),
    pid TEXT UNIQUE, token_hash TEXT UNIQUE, name TEXT, created INTEGER NOT NULL, last_seen INTEGER NOT NULL,
    points INTEGER NOT NULL DEFAULT 0, merged_into INTEGER, merged_at INTEGER, excluded TEXT,
    CHECK ((kind = 'account' AND pid IS NOT NULL AND token_hash IS NULL) OR (kind = 'guest' AND pid IS NULL AND token_hash IS NOT NULL)));
  CREATE TABLE items (holder INTEGER NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (holder, kind));
  CREATE TABLE pieces (holder INTEGER NOT NULL, season TEXT NOT NULL, set_id TEXT NOT NULL, piece INTEGER NOT NULL, at INTEGER NOT NULL,
    PRIMARY KEY (holder, season, set_id, piece));
  CREATE TABLE sets_done (holder INTEGER NOT NULL, season TEXT NOT NULL, set_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (holder, season, set_id));
  CREATE TABLE unlocks (holder INTEGER NOT NULL, unlock TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (holder, unlock));
  CREATE TABLE taken (holder INTEGER NOT NULL, spot TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (holder, spot));
  CREATE TABLE finds (id INTEGER PRIMARY KEY AUTOINCREMENT, holder INTEGER NOT NULL, ts INTEGER NOT NULL, kind TEXT NOT NULL,
    set_id TEXT, piece INTEGER, place TEXT NOT NULL);
  CREATE INDEX finds_holder ON finds(holder, id);
  CREATE TABLE pickups (id INTEGER PRIMARY KEY AUTOINCREMENT, holder INTEGER NOT NULL, ts INTEGER NOT NULL, spot TEXT NOT NULL,
    kind TEXT NOT NULL, set_id TEXT, piece INTEGER, x REAL NOT NULL, y REAL NOT NULL, z REAL NOT NULL,
    season TEXT, scored INTEGER NOT NULL DEFAULT 0, points INTEGER NOT NULL DEFAULT 0, signed_in INTEGER NOT NULL,
    conn TEXT NOT NULL, ip_hash TEXT, session TEXT, path TEXT NOT NULL, merged_from INTEGER);
  CREATE INDEX pickups_holder ON pickups(holder, id);
  CREATE INDEX pickups_season ON pickups(season, scored, holder);
  CREATE TABLE scores (season TEXT NOT NULL, holder INTEGER NOT NULL, points INTEGER NOT NULL, at INTEGER NOT NULL,
    sets INTEGER NOT NULL DEFAULT 0, complete_at INTEGER, PRIMARY KEY (season, holder));
  `,
  // 2: seasons as the server first started them, with a private placement seed (never logged, never sent)
  `
  CREATE TABLE seasons (id TEXT PRIMARY KEY, start INTEGER NOT NULL, end_at INTEGER NOT NULL, rule TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '', seed TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
  `,
];

export function openHuntStore({ env = process.env, file, now = Date.now } = {}) {
  const dir = dataDir(env);
  const path = file ?? join(dir, 'hunt.sqlite');
  if (path !== ':memory:') {
    if (!file) ensureDataDir(dir);
    try { closeSync(openSync(path, 'a', 0o600)); chmodSync(path, 0o600); } catch {}
  }
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout = 3000');
  if (path !== ':memory:') { db.exec('PRAGMA journal_mode = WAL'); db.exec('PRAGMA synchronous = NORMAL'); }
  const ver = Number(db.prepare('PRAGMA user_version').get().user_version);
  for (let v = ver; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN IMMEDIATE');
    try { db.exec(MIGRATIONS[v]); db.exec(`PRAGMA user_version = ${v + 1}`); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  if (path !== ':memory:') for (const f of [path, `${path}-wal`, `${path}-shm`]) { try { if (existsSync(f)) chmodSync(f, 0o600); } catch {} }

  const q = {};
  const P = (k, sql) => { q[k] = db.prepare(sql); };
  P('holder', 'SELECT * FROM holders WHERE id = ?');
  P('byPid', "SELECT * FROM holders WHERE kind = 'account' AND pid = ?");
  P('byToken', "SELECT * FROM holders WHERE kind = 'guest' AND token_hash = ?");
  P('insAccount', "INSERT INTO holders (kind, pid, name, created, last_seen) VALUES ('account', ?, ?, ?, ?)");
  P('insGuest', "INSERT INTO holders (kind, token_hash, created, last_seen) VALUES ('guest', ?, ?, ?)");
  P('seen', 'UPDATE holders SET last_seen = ? WHERE id = ?');
  P('seenName', 'UPDATE holders SET last_seen = ?, name = ? WHERE id = ?');
  P('addPoints', 'UPDATE holders SET points = points + ? WHERE id = ?');
  P('items', 'SELECT kind, n FROM items WHERE holder = ?');
  P('itemAdd', 'INSERT INTO items (holder, kind, n) VALUES (?, ?, ?) ON CONFLICT(holder, kind) DO UPDATE SET n = n + excluded.n');
  P('itemGet', 'SELECT n FROM items WHERE holder = ? AND kind = ?');
  P('itemTake', 'UPDATE items SET n = n - ? WHERE holder = ? AND kind = ? AND n >= ?');
  P('itemDrop', 'DELETE FROM items WHERE holder = ? AND kind = ? AND n <= 0');
  P('pieces', 'SELECT set_id, piece FROM pieces WHERE holder = ? AND season = ?');
  P('pieceAdd', 'INSERT OR IGNORE INTO pieces (holder, season, set_id, piece, at) VALUES (?, ?, ?, ?, ?)');
  P('pieceCount', 'SELECT COUNT(*) n FROM pieces WHERE holder = ? AND season = ? AND set_id = ?');
  P('setDone', 'INSERT OR IGNORE INTO sets_done (holder, season, set_id, at) VALUES (?, ?, ?, ?)');
  P('setsDone', 'SELECT set_id FROM sets_done WHERE holder = ? AND season = ?');
  P('unlocks', 'SELECT unlock FROM unlocks WHERE holder = ? ORDER BY at');
  P('unlockAdd', 'INSERT OR IGNORE INTO unlocks (holder, unlock, at) VALUES (?, ?, ?)');
  P('taken', 'SELECT spot, at FROM taken WHERE holder = ?');
  P('take', 'INSERT INTO taken (holder, spot, at) VALUES (?, ?, ?) ON CONFLICT(holder, spot) DO UPDATE SET at = MAX(at, excluded.at)');
  P('takenAt', 'SELECT at FROM taken WHERE holder = ? AND spot = ?');
  P('findAdd', 'INSERT INTO finds (holder, ts, kind, set_id, piece, place) VALUES (?, ?, ?, ?, ?, ?)');
  P('found', 'SELECT kind, set_id, piece, place, ts FROM finds WHERE holder = ? ORDER BY id DESC LIMIT ?');
  P('pickAdd', `INSERT INTO pickups (holder, ts, spot, kind, set_id, piece, x, y, z, season, scored, points, signed_in, conn, ip_hash, session, path)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  P('lastPick', 'SELECT * FROM pickups WHERE holder = ? ORDER BY id DESC LIMIT 1');
  P('scoredPieces', "SELECT COUNT(DISTINCT piece) n FROM pickups WHERE holder = ? AND season = ? AND scored = 1 AND set_id = ?");
  P('scoredSets', 'SELECT COUNT(*) n FROM (SELECT set_id FROM pickups WHERE holder = ? AND season = ? AND scored = 1 AND set_id IS NOT NULL GROUP BY set_id HAVING COUNT(DISTINCT piece) >= 5)');
  P('scoredRare', "SELECT COUNT(DISTINCT kind) n FROM pickups WHERE holder = ? AND season = ? AND scored = 1 AND kind IN ('feather', 'lens', 'compass', 'postcard')");
  P('score', 'SELECT * FROM scores WHERE season = ? AND holder = ?');
  P('scorePut', `INSERT INTO scores (season, holder, points, at, sets, complete_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(season, holder) DO UPDATE SET points = excluded.points, at = excluded.at, sets = excluded.sets, complete_at = COALESCE(scores.complete_at, excluded.complete_at)`);

  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
  }

  const store = {
    db, path, q, now, tx,
    /** account holder for a pid (created on first use) */
    account(pid, name) {
      const t = now();
      let h = q.byPid.get(pid);
      if (!h) { q.insAccount.run(pid, name ?? null, t, t); h = q.byPid.get(pid); }
      else q.seenName.run(t, name ?? h.name, h.id);
      return h;
    },
    /** a live guest bag by token hash; {retired:true} for a merged bag; null when unknown */
    guest(tokenHash) {
      const h = q.byToken.get(tokenHash);
      if (!h) return null;
      if (h.merged_into != null) return { retired: true };
      return h;
    },
    createGuest(tokenHash) {
      const t = now();
      q.insGuest.run(tokenHash, t, t);
      return q.byToken.get(tokenHash);
    },
    touch(id) { q.seen.run(now(), id); },
    taken(id) { return new Map(q.taken.all(id).map((r) => [r.spot, Number(r.at)])); },
    unlocks(id) { return q.unlocks.all(id).map((r) => r.unlock); },

    /** the bag snapshot (docs/HUNT.md) */
    bag(id, season, setIds) {
      const h = q.holder.get(id);
      const items = {};
      for (const r of q.items.all(id)) items[r.kind] = Number(r.n);
      const sets = {};
      for (const s of setIds) sets[s] = { have: [false, false, false, false, false], done: false };
      for (const r of q.pieces.all(id, season || '')) if (sets[r.set_id]) sets[r.set_id].have[r.piece] = true;
      for (const r of q.setsDone.all(id, season || '')) if (sets[r.set_id]) sets[r.set_id].done = true;
      const found = q.found.all(id, FOUND_MAX).map((r) => ({ kind: r.kind, ...(r.set_id ? { set: r.set_id, piece: Number(r.piece) } : {}), place: r.place, ts: Number(r.ts) }));
      const sc = season ? q.score.get(season, id) : null;
      return { items, found, sets, unlocked: store.unlocks(id), points: Number(h?.points || 0), seasonPoints: sc ? Number(sc.points) : 0 };
    },

    /**
     * A pickup in one transaction. p: {holder, signedIn, spot, at, pos, season: {key, scoring}, conn, ipHash, session, path,
     * place, points, setIds, rareKinds, unlockOf(setId), everythingUnlock, bonus: {set, everything}}
     * -> {ok:false} when the spot was taken meanwhile, else {n, gained, unlocked, seasonPoints, setDone, everything}
     */
    pickup(p) {
      return tx(() => {
        const h = p.holder, s = p.spot, t = p.at;
        const hr = q.holder.get(h);
        // a guest bag merged meanwhile, or a holder forgotten with its account (deleted): nothing is written under it
        if (!hr || hr.merged_into != null) return { ok: false, retired: true };
        const prev = q.takenAt.get(h, s.id);
        if (prev && !p.available(Number(prev.at))) return { ok: false };
        q.take.run(h, s.id, t);
        q.itemAdd.run(h, s.kind, 1);
        const n = Number(q.itemGet.get(h, s.kind).n);
        q.findAdd.run(h, t, s.kind, s.set ?? null, s.set ? s.piece : null, s.place);
        let gained = p.points;
        const unlocked = [];
        let setDone = false, everything = false;
        const key = p.season.key || '';
        if (s.set) {
          q.pieceAdd.run(h, key, s.set, s.piece, t);
          if (Number(q.pieceCount.get(h, key, s.set).n) >= 5 && Number(q.setDone.run(h, key, s.set, t).changes) === 1) {
            setDone = true; gained += p.bonus.set;
            const u = p.unlockOf(s.set);
            if (u && Number(q.unlockAdd.run(h, u, t).changes) === 1) unlocked.push(u);
          }
        }
        // everything: every set done (this season key) and one of each rare kind in the bag
        if (setDone || s.tier === 'rare') {
          const done = q.setsDone.all(h, key).length >= p.setIds.length;
          const rare = p.rareKinds.every((k) => Number(q.itemGet.get(h, k)?.n || 0) > 0);
          if (done && rare && Number(q.setDone.run(h, key, '*', t).changes) === 1) {
            everything = true; gained += p.bonus.everything;
            if (Number(q.unlockAdd.run(h, p.everythingUnlock, t).changes) === 1) unlocked.push(p.everythingUnlock);
          }
        }
        q.addPoints.run(gained, h);
        // season score: only a signed-in pickup inside the season window (p.season.scoring), counted from scored pickups
        let scorePts = 0, seasonPoints = 0;
        if (p.season.scoring) {
          const sid = p.season.id;
          scorePts = p.points;
          // the bonuses count when the scored pickups themselves complete the set / everything
          const scoredBefore = s.set ? Number(q.scoredPieces.get(h, sid, s.set).n) : 0;
          const pieceNew = s.set ? !q.db_pieceScored(h, sid, s.set, s.piece) : false;
          if (s.set && pieceNew && scoredBefore + 1 >= 5) scorePts += p.bonus.set;
          q.pickAdd.run(h, t, s.id, s.kind, s.set ?? null, s.set ? s.piece : null, p.pos.x, p.pos.y, p.pos.z, sid, 1, 0, 1, p.conn, p.ipHash, p.session, JSON.stringify(p.path));
          const pickId = Number(db.prepare('SELECT last_insert_rowid() id').get().id);
          const sets = Number(q.scoredSets.get(h, sid).n);
          const rareN = Number(q.scoredRare.get(h, sid).n);
          const old = q.score.get(sid, h);
          const complete = sets >= p.setIds.length && rareN >= p.rareKinds.length;
          if (complete && !old?.complete_at) scorePts += p.bonus.everything;
          db.prepare('UPDATE pickups SET points = ? WHERE id = ?').run(scorePts, pickId);
          const total = Number(old?.points || 0) + scorePts;
          q.scorePut.run(sid, h, total, scorePts > 0 ? t : Number(old?.at || t), sets, complete ? t : null);
          seasonPoints = total;
        } else {
          q.pickAdd.run(h, t, s.id, s.kind, s.set ?? null, s.set ? s.piece : null, p.pos.x, p.pos.y, p.pos.z, p.season.id || null, 0, 0, p.signedIn ? 1 : 0, p.conn, p.ipHash, p.session, JSON.stringify(p.path));
          const sc = p.season.id ? q.score.get(p.season.id, h) : null;
          seasonPoints = sc ? Number(sc.points) : 0;
        }
        return { ok: true, n, gained, unlocked, setDone, everything, seasonPoints, scorePts };
      });
    },

    /**
     * Hand finds in to a quest giver (wave 3B story): up to n of one kind leave the holder's bag, in one transaction.
     * Only the items row changes: points, the season score, finds, pieces and unlocks stay as they are.
     * -> {ok: false} for a holder that is gone or merged, else {ok: true, taken, n} (taken may be less than asked, 0 too)
     */
    give(holder, kind, n, { all = false } = {}) {
      return tx(() => {
        const hr = q.holder.get(holder);
        if (!hr || hr.merged_into != null) return { ok: false };
        const have = Number(q.itemGet.get(holder, kind)?.n || 0);
        if (all && have < (n | 0)) return { ok: true, taken: 0, n: have }; // all or nothing (the year server's take)
        const taken = Math.max(0, Math.min(have, n | 0));
        if (taken > 0) { q.itemTake.run(taken, holder, kind, taken); q.itemDrop.run(holder, kind); }
        return { ok: true, taken, n: have - taken };
      });
    },

    /** Finds taken for a quest that then was not recorded (server/year): they go back to the holder's bag. -> ok */
    putBack(holder, kind, n) {
      return tx(() => {
        const hr = q.holder.get(holder);
        if (!hr || hr.merged_into != null || !(n > 0)) return false;
        q.itemAdd.run(holder, kind, n | 0);
        return true;
      });
    },

    /**
     * Sign-in: the guest bag moves into the account, once. Items add up, unlocks and set pieces join, finds and the
     * pickup log move (guest pickups never score), taken spots of common kinds move (a common find already taken today
     * stays taken until midnight); rare and set-piece spots do not, so a guest's pickup never locks the account out of
     * scoring that spot in the season (skipTaken(spotId) -> true for those).
     * -> true when this call merged the bag
     */
    merge(guestId, accountId, skipTaken) {
      return tx(() => {
        const t = now();
        // only into an account's row that exists: a bag is never emptied into rows nobody holds (review of #171, Neon)
        if (q.holder.get(accountId)?.kind !== 'account') return false;
        const r = db.prepare("UPDATE holders SET merged_into = ?, merged_at = ? WHERE id = ? AND kind = 'guest' AND merged_into IS NULL").run(accountId, t, guestId);
        if (Number(r.changes) !== 1) return false;
        for (const it of q.items.all(guestId)) q.itemAdd.run(accountId, it.kind, it.n);
        db.prepare('DELETE FROM items WHERE holder = ?').run(guestId);
        db.prepare('INSERT OR IGNORE INTO unlocks (holder, unlock, at) SELECT ?, unlock, at FROM unlocks WHERE holder = ?').run(accountId, guestId);
        db.prepare('INSERT OR IGNORE INTO pieces (holder, season, set_id, piece, at) SELECT ?, season, set_id, piece, at FROM pieces WHERE holder = ?').run(accountId, guestId);
        db.prepare('INSERT OR IGNORE INTO sets_done (holder, season, set_id, at) SELECT ?, season, set_id, at FROM sets_done WHERE holder = ?').run(accountId, guestId);
        for (const tk of q.taken.all(guestId)) if (!skipTaken(tk.spot)) q.take.run(accountId, tk.spot, tk.at);
        db.prepare('UPDATE finds SET holder = ? WHERE holder = ?').run(accountId, guestId);
        db.prepare('UPDATE pickups SET holder = ?, merged_from = ?, scored = 0, points = 0 WHERE holder = ?').run(accountId, guestId, guestId);
        const g = q.holder.get(guestId);
        q.addPoints.run(Number(g.points), accountId);
        for (const tb of ['unlocks', 'pieces', 'sets_done', 'taken']) db.prepare(`DELETE FROM ${tb} WHERE holder = ?`).run(guestId);
        db.prepare('UPDATE holders SET points = 0 WHERE id = ?').run(guestId);
        return true;
      });
    },

    /**
     * The standing, for the public message and every CLI command alike. Rows: season score rows of account holders
     * that pass huntEligibility (server/hunt/eligibility.js: not excluded, not banned by isBanned(pid)) and have points.
     * rule 'points': most points, earlier time reaching that score first; all ranked.
     * rule 'first': only holders that completed everything are ranked, by completion time; the others follow with
     * rank null (listed, never ranked), by points. Nobody holds rank 1 while nobody has completed.
     * -> {all: [...], top: all.slice(0, limit)}; each {rank|null, holder, pid, name, points, sets, at, complete}
     */
    standing(season, rule, { limit = 20, isBanned } = {}) {
      const order = rule === 'first'
        ? 'CASE WHEN s.complete_at IS NULL THEN 1 ELSE 0 END, s.complete_at, s.points DESC, s.at, h.id'
        : 's.points DESC, s.at, h.id';
      const rows = db.prepare(`SELECT h.id, h.kind, h.pid, h.name, h.excluded, s.points, s.at, s.sets, s.complete_at FROM scores s
        JOIN holders h ON h.id = s.holder AND h.kind = 'account' AND h.pid IS NOT NULL
        WHERE s.season = ? AND s.points > 0 ORDER BY ${order}`).all(season);
      const out = [];
      let ranked = 0;
      for (const r of rows) {
        if (!huntEligibility(r, isBanned).ok) continue;
        const complete = r.complete_at != null ? Number(r.complete_at) : null;
        const rank = rule === 'first' && complete == null ? null : ++ranked;
        out.push({ rank, holder: Number(r.id), pid: r.pid, name: r.name || 'Player', points: Number(r.points), sets: Number(r.sets), at: Number(r.at), complete });
      }
      return { all: out, top: out.slice(0, limit) };
    },

    /** the season row the server stores on its first start with it: settings from the environment, the seed made once
     * (random, 32 bytes) and kept; HUNT_SEED, when set, is never stored. -> row */
    seasonPut(sz) {
      return tx(() => {
        const t = now();
        const old = db.prepare('SELECT * FROM seasons WHERE id = ?').get(sz.id);
        if (old) db.prepare('UPDATE seasons SET start = ?, end_at = ?, rule = ?, text = ?, updated = ? WHERE id = ?').run(sz.start, sz.end, sz.rule, sz.text || '', t, sz.id);
        else db.prepare('INSERT INTO seasons (id, start, end_at, rule, text, seed, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(sz.id, sz.start, sz.end, sz.rule, sz.text || '', randomBytes(32).toString('base64url'), t, t);
        return db.prepare('SELECT * FROM seasons WHERE id = ?').get(sz.id);
      });
    },
    /** a new private seed for a season nothing has been picked in yet -> true when changed */
    seasonReseed(id) {
      return tx(() => {
        if (db.prepare('SELECT 1 x FROM pickups WHERE season = ? LIMIT 1').get(String(id))) return false;
        return Number(db.prepare('UPDATE seasons SET seed = ?, updated = ? WHERE id = ?').run(randomBytes(32).toString('base64url'), now(), String(id)).changes) === 1;
      });
    },
    /** a stored season as a season config ({id, start, end, rule, text}) plus its seed; null when unknown */
    seasonGet(id) {
      const r = db.prepare('SELECT * FROM seasons WHERE id = ?').get(String(id));
      return r ? { id: r.id, start: Number(r.start), end: Number(r.end_at), rule: r.rule, text: r.text, seed: r.seed } : null;
    },

    /**
     * An account was deleted (docs/SAFETY.md §12): its holder, every row under it and the guest bags merged into it
     * (with theirs) go, in one transaction. keepExcluded and the holder excluded: the holder row is replaced by a
     * stripped row (pid, kind, created, excluded; name NULL, points 0, nothing under it) with a fresh AUTOINCREMENT id,
     * so the exclusion holds if the account comes back and stale holder ids cannot target it. maxId, when set, skips
     * any holder with id > maxId (already replaced by a newer revival after the deletion that asked for this forget).
     * -> counts per table {holders, items, ..., scores, stripped}
     */
    forgetAccount(pid, { keepExcluded = false, maxId = null } = {}) {
      return tx(() => forgetIn(pid, keepExcluded, maxId));
    },
    /**
     * After a crash between the chat deletion and this file, or a deletion by the admin tool: every account holder in
     * `pids` (the pids the chat file's audit names as deleted) and every stripped holder (kept for an exclusion: no
     * name, nothing under it) whose pid statusOf(pid) does not call 'live' is forgotten ('held': kept stripped while
     * excluded); then every row whose holder no longer exists. Never by absence alone: a holder whose pid the chat
     * file simply does not know (a chat.sqlite replaced, or restored from an older copy) keeps its record, and so do
     * guest bags not merged into a deleted account. One transaction.
     * -> {forgotten: [pid whose record changed], orphans: rows removed}
     */
    reconcile(statusOf, { pids = [] } = {}) {
      return tx(() => {
        const cand = new Set(pids);
        for (const r of db.prepare("SELECT pid FROM holders WHERE kind = 'account' AND name IS NULL").all()) cand.add(r.pid);
        const forgotten = [];
        for (const pid of cand) {
          if (!q.byPid.get(pid)) continue;
          const st = statusOf(pid);
          if (st === 'live') continue;
          const c = forgetIn(pid, st === 'held');
          if (Object.entries(c).some(([k, n]) => k !== 'stripped' && n > 0) || c.stripped > 1) forgotten.push(pid);
        }
        let orphans = 0;
        for (const tb of HOLDER_TABLES) orphans += Number(db.prepare(`DELETE FROM ${tb} WHERE holder NOT IN (SELECT id FROM holders)`).run().changes);
        return { forgotten, orphans };
      });
    },

    /**
     * reconcile() against the chat store of the same DATA_DIR (passed in: its accountStatus, heldMarks, releaseMark,
     * deletedPids; this file never opens chat.sqlite). A mark held for an exclusion that no longer exists
     * (hunt-include, or no record) is released first, so it retires like any other mark.
     */
    reconcileWithChat(cs) {
      for (const pid of cs.heldMarks()) { const h = q.byPid.get(pid); if (!h || h.excluded == null) cs.releaseMark(pid); }
      return store.reconcile((pid) => cs.accountStatus(pid), { pids: cs.deletedPids().map((d) => d.pid) });
    },

    /** delete guest bags unused for GUEST_TTL_MS (and retired ones as old) */
    purge() {
      const cut = now() - GUEST_TTL_MS;
      return tx(() => {
        const ids = db.prepare("SELECT id FROM holders WHERE kind = 'guest' AND last_seen < ?").all(cut).map((r) => r.id);
        for (const id of ids) {
          for (const tb of ['items', 'pieces', 'sets_done', 'unlocks', 'taken', 'finds', 'pickups']) db.prepare(`DELETE FROM ${tb} WHERE holder = ?`).run(id);
          db.prepare('DELETE FROM holders WHERE id = ?').run(id);
        }
        return ids.length;
      });
    },
    close() { try { db.close(); } catch {} },
  };
  // forgetAccount's work inside the caller's transaction. stripped: 0 (gone), 1 (already stripped), 2 (stripped now)
  function forgetIn(pid, keepExcluded, maxId = null) {
    const out = { holders: 0 };
    for (const tb of HOLDER_TABLES) out[tb] = 0;
    out.stripped = 0;
    const h = q.byPid.get(pid);
    if (!h) return out;
    if (maxId != null && Number(h.id) > maxId) return out;
    const bags = db.prepare("SELECT id FROM holders WHERE kind = 'guest' AND merged_into = ?").all(h.id).map((r) => Number(r.id));
    for (const id of [Number(h.id), ...bags]) {
      for (const tb of HOLDER_TABLES) out[tb] += Number(db.prepare(`DELETE FROM ${tb} WHERE holder = ?`).run(id).changes);
    }
    for (const id of bags) out.holders += Number(db.prepare('DELETE FROM holders WHERE id = ?').run(id).changes);
    if (keepExcluded && h.excluded != null) {
      const hadChild = bags.length > 0 || HOLDER_TABLES.some((tb) => out[tb] > 0);
      const was = !hadChild && h.name == null && Number(h.points) === 0 && Number(h.last_seen) === Number(h.created) && h.merged_into == null && h.merged_at == null;
      if (was) {
        out.stripped = 1;
      } else {
        // replace the row so AUTOINCREMENT assigns a strictly greater id: old cached holders/pickups cannot target it,
        // and a concurrent cli.js delete-account passing maxId sees that this holder was already stripped (#267)
        db.prepare('DELETE FROM holders WHERE id = ?').run(h.id);
        db.prepare("INSERT INTO holders (kind, pid, name, created, last_seen, points, excluded) VALUES ('account', ?, NULL, ?, ?, 0, ?)").run(h.pid, h.created, h.created, h.excluded);
        out.stripped = 2;
      }
    } else out.holders += Number(db.prepare('DELETE FROM holders WHERE id = ?').run(h.id).changes);
    return out;
  }
  q.db_pieceScored = (h, sid, set, piece) => !!db.prepare('SELECT 1 x FROM pickups WHERE holder = ? AND season = ? AND scored = 1 AND set_id = ? AND piece = ? LIMIT 1').get(h, sid, set, piece);
  return store;
}
