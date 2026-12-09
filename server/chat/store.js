// SQLite storage for chat, accounts and moderation (node:sqlite, built into Node 24).
// Shared by the running server (server/chat/index.js) and the admin CLI (server/admin/cli.js): WAL mode,
// busy timeout, every write is a single statement or a short transaction.
import { DatabaseSync } from 'node:sqlite';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync, chmodSync, openSync, closeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonIp, capKey } from '../core/ip.js';

export const PERMANENT = 253402300799000; // 9999-12-31: "until" for permanent sanctions
const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** DATA_DIR resolved like server/core/config.js does: relative paths against the repo root (not the cwd), so the
 * server and `server/admin/cli.js` open the same database wherever they are started from. */
export function dataDir(env = process.env) {
  return resolve(REPO_ROOT, env.DATA_DIR || 'server/data');
}

/** Create DATA_DIR if needed and make it private (0700): it holds the database and secret.key. */
export function ensureDataDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { chmodSync(dir, 0o700); } catch {}
}

/**
 * Server secret for HMACs (email hash, IP hash, code hash). CHAT_SECRET from env (>= 32 chars) wins; otherwise
 * DATA_DIR/secret.key is created once with 32 random bytes (mode 0600). Losing it makes every stored email and
 * IP hash unrecognisable (accounts would be new on next sign-in, IP bans stop matching).
 */
export function loadSecret(env = process.env, dir = dataDir(env), { memory = false } = {}) {
  if (env.CHAT_SECRET) {
    if (env.CHAT_SECRET.length < 32) throw new Error('CHAT_SECRET must be at least 32 characters');
    return Buffer.from(env.CHAT_SECRET, 'utf8');
  }
  if (memory) return randomBytes(32);
  const file = join(dir, 'secret.key');
  if (existsSync(file)) {
    const b = Buffer.from(readFileSync(file, 'utf8').trim(), 'hex');
    if (b.length >= 32) return b;
    throw new Error(`${file} is corrupt (expected 64 hex characters)`);
  }
  ensureDataDir(dir);
  const b = randomBytes(32);
  writeFileSync(file, b.toString('hex') + '\n', { mode: 0o600, flag: 'wx' });
  try { chmodSync(file, 0o600); } catch {}
  return b;
}

/** Lower-case, NFKC, trim; drops a "+tag" in the local part (so a+1@unr.edu and a@unr.edu are one account). */
export function normalizeEmail(raw) {
  if (typeof raw !== 'string' || raw.length > 254) return null;
  const s = raw.normalize('NFKC').trim().toLowerCase();
  const m = /^([a-z0-9._%+-]{1,64})@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/.exec(s);
  if (!m) return null;
  let local = m[1];
  const plus = local.indexOf('+');
  if (plus === 0) return null;
  if (plus > 0) local = local.slice(0, plus);
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null;
  return { email: `${local}@${m[2]}`, local, domain: m[2] };
}

/** Exact domain match only (no wildcards: see docs/SAFETY.md). */
export function domainAllowed(domain, rules) {
  return rules.includes(domain);
}

/**
 * Canonical form used for hashing: domain aliases folded ("nevada.unr.edu=unr.edu": netid@nevada.unr.edu and
 * netid@unr.edu are the same mailbox, so they map to one account and one ban), googlemail.com -> gmail.com,
 * and dots stripped from the Gmail local part (Gmail ignores dots; normalizeEmail already stripped "+tag").
 */
export function canonicalEmail(norm, aliases) {
  const mapped = aliases[norm.domain] || norm.domain;
  const domain = mapped === 'googlemail.com' ? 'gmail.com' : mapped;
  const local = domain === 'gmail.com' ? norm.local.replace(/\./g, '') : norm.local;
  return `${local}@${domain}`;
}

export function parseAliases(spec) {
  const out = {};
  for (const pair of String(spec || '').split(',')) {
    const [a, b] = pair.split('=').map((x) => (x || '').trim().toLowerCase());
    if (a && b) out[a] = b;
  }
  return out;
}

/** IPv4 as is; IPv4-mapped IPv6 -> IPv4; IPv6 -> its /64 prefix (one household/device usually owns a /64). */
// Same canonical form and /64 fold as the connection caps (server/core/ip.js; launch re-review, Neon N1): mapped forms in
// any spelling (`::FFFF:c633:6404`, `0:0:0:0:0:ffff:198.51.100.4`) are the IPv4 address.
export function normalizeIp(ip) {
  if (typeof ip !== 'string') return '';
  const c = canonIp(ip);
  return c === 'unknown' ? ip.trim().toLowerCase() : capKey(c);
}

export function makeHasher(secret) {
  const hmac = (tag, v) => createHmac('sha256', secret).update(`${tag}:${v}`).digest('hex');
  return {
    email: (normEmail) => hmac('email', normEmail),
    ip: (ip) => hmac('ip', normalizeIp(ip)).slice(0, 32),
    code: (emailHash, code) => hmac('code', `${emailHash}:${code}`),
    token: (token) => createHash('sha256').update(String(token)).digest('hex'),
  };
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT, updated INTEGER);
CREATE TABLE IF NOT EXISTS accounts (
  pid TEXT PRIMARY KEY, email_hash TEXT UNIQUE NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL,
  last_seen INTEGER, last_ip_hash TEXT, pm_pref TEXT NOT NULL DEFAULT 'everyone', self_muted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, pid TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_pid ON sessions(pid);
CREATE TABLE IF NOT EXISTS codes (email_hash TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, sent_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS counters (key TEXT PRIMARY KEY, n INTEGER NOT NULL, window_start INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS blocks (owner TEXT NOT NULL, target TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (owner, target));
CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, ch TEXT NOT NULL,
  from_pid TEXT NOT NULL, from_name TEXT NOT NULL, to_pid TEXT, text TEXT NOT NULL, flags TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS messages_ts ON messages(ts);
CREATE INDEX IF NOT EXISTS messages_ch ON messages(ch, id);
CREATE INDEX IF NOT EXISTS messages_to ON messages(to_pid, id);
CREATE INDEX IF NOT EXISTS messages_from ON messages(from_pid, id);
CREATE TABLE IF NOT EXISTS reports (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL,
  reporter_pid TEXT, reporter_ip_hash TEXT, target_pid TEXT, target_ip_hash TEXT, target_name TEXT, msg_id INTEGER,
  reason TEXT NOT NULL, note TEXT, context TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', resolved_ts INTEGER, resolution TEXT);
CREATE INDEX IF NOT EXISTS reports_ts ON reports(ts);
CREATE INDEX IF NOT EXISTS reports_status ON reports(status, id);
CREATE TABLE IF NOT EXISTS sanctions (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, key TEXT NOT NULL,
  until INTEGER NOT NULL, reason TEXT, created INTEGER NOT NULL, lifted INTEGER);
CREATE INDEX IF NOT EXISTS sanctions_key ON sanctions(kind, key);
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT);
CREATE TABLE IF NOT EXISTS unr_welcome_claims (email_hash TEXT PRIMARY KEY, granted_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS unr_chest_claims (email_hash TEXT PRIMARY KEY, granted_at INTEGER NOT NULL);
`;

/**
 * Open (and migrate) the database. `file` ':memory:' for tests.
 */
export function openStore({ env = process.env, file, now = Date.now } = {}) {
  const dir = dataDir(env);
  const path = file ?? join(dir, 'chat.sqlite');
  if (path !== ':memory:') {
    if (!file) ensureDataDir(dir);
    // create the file 0600 before SQLite opens it (SQLite gives -wal/-shm the main file's mode)
    try { closeSync(openSync(path, 'a', 0o600)); chmodSync(path, 0o600); } catch {}
  }
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout = 3000');
  if (path !== ':memory:') { db.exec('PRAGMA journal_mode = WAL'); db.exec('PRAGMA synchronous = NORMAL'); }
  db.exec(SCHEMA);
  // launch: ambient (server-simulated) players' lines, blocks of them and reports about them carry a flag
  for (const t of ['messages', 'reports', 'blocks']) {
    const cols = db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
    if (!cols.includes('ambient')) db.exec(`ALTER TABLE ${t} ADD COLUMN ambient INTEGER NOT NULL DEFAULT 0`);
  }
  db.exec('CREATE INDEX IF NOT EXISTS messages_amb ON messages(ambient, ch, id)');
  // mmo2 (chat open): the terms version an account accepted, when, and a deletion mark (kept only while sanctioned)
  {
    const cols = db.prepare('PRAGMA table_info(accounts)').all().map((c) => c.name);
    if (!cols.includes('terms_version')) db.exec('ALTER TABLE accounts ADD COLUMN terms_version TEXT');
    if (!cols.includes('terms_ts')) db.exec('ALTER TABLE accounts ADD COLUMN terms_ts INTEGER');
    if (!cols.includes('deleted')) db.exec('ALTER TABLE accounts ADD COLUMN deleted INTEGER');
    // wave 2: a deletion mark held by something outside chat ('hunt': the account's hunt exclusion, docs/SAFETY.md §12)
    if (!cols.includes('held')) db.exec('ALTER TABLE accounts ADD COLUMN held TEXT');
    // wave 3B: 1 = the last code sign-in was to a UNR address (a student), 0 = another allowed domain (a visitor),
    // NULL = an account from before this column (server/chat/verified.js decides from the domain list then)
    if (!cols.includes('unr')) db.exec('ALTER TABLE accounts ADD COLUMN unr INTEGER');
    // wave 3C (open sign-up & UNR perks): optional linked UNR address hash (for accounts that signed up with a
    // non-UNR e-mail and later verified @unr.edu) plus a one-time Wolf Bucks welcome flag for the ECON lane to redeem.
    if (!cols.includes('unr_email_hash')) db.exec('ALTER TABLE accounts ADD COLUMN unr_email_hash TEXT');
    if (!cols.includes('unr_welcome_pending')) db.exec('ALTER TABLE accounts ADD COLUMN unr_welcome_pending INTEGER NOT NULL DEFAULT 0');
    if (!cols.includes('unr_welcome_granted')) db.exec('ALTER TABLE accounts ADD COLUMN unr_welcome_granted INTEGER NOT NULL DEFAULT 0');
    if (!cols.includes('unr_chest_pending')) db.exec('ALTER TABLE accounts ADD COLUMN unr_chest_pending INTEGER NOT NULL DEFAULT 0');
    if (!cols.includes('unr_chest_granted')) db.exec('ALTER TABLE accounts ADD COLUMN unr_chest_granted INTEGER NOT NULL DEFAULT 0');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS accounts_unr_email ON accounts(unr_email_hash) WHERE unr_email_hash IS NOT NULL AND deleted IS NULL');
  if (path !== ':memory:') for (const f of [path, `${path}-wal`, `${path}-shm`]) { try { if (existsSync(f)) chmodSync(f, 0o600); } catch {} }

  const q = {};
  const P = (name, sql) => { q[name] = db.prepare(sql); };
  P('getSetting', 'SELECT v FROM settings WHERE k = ?');
  P('setSetting', 'INSERT INTO settings (k, v, updated) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated = excluded.updated');
  P('delSetting', 'DELETE FROM settings WHERE k = ?');
  P('accByEmail', 'SELECT * FROM accounts WHERE email_hash = ?');
  P('accByUnrEmail', 'SELECT * FROM accounts WHERE unr_email_hash = ? ORDER BY deleted IS NULL DESC LIMIT 1');
  P('accByPid', 'SELECT * FROM accounts WHERE pid = ?');
  P('accNameUsed', 'SELECT 1 AS x FROM accounts WHERE lower(name) = lower(?) AND deleted IS NULL LIMIT 1');
  P('accInsert', 'INSERT INTO accounts (pid, email_hash, name, created, last_seen, last_ip_hash) VALUES (?, ?, ?, ?, ?, ?)');
  P('accSeen', 'UPDATE accounts SET last_seen = ?, last_ip_hash = ? WHERE pid = ? AND deleted IS NULL');
  P('accPmPref', 'UPDATE accounts SET pm_pref = ? WHERE pid = ?');
  P('accSelfMute', 'UPDATE accounts SET self_muted = ? WHERE pid = ?');
  P('accTerms', 'UPDATE accounts SET terms_version = ?, terms_ts = ? WHERE pid = ?');
  P('accUnr', 'UPDATE accounts SET unr = ? WHERE pid = ?');
  P('accUnrWelcome', 'UPDATE accounts SET unr = 1, unr_welcome_pending = 1, unr_welcome_granted = 1 WHERE pid = ?');
  P('accUnrLink', 'UPDATE accounts SET unr = 1, unr_email_hash = ? WHERE pid = ? AND deleted IS NULL');
  P('accUnrLinkWelcome', 'UPDATE accounts SET unr = 1, unr_email_hash = ?, unr_welcome_pending = 1, unr_welcome_granted = 1 WHERE pid = ? AND deleted IS NULL');
  P('unrClaimHas', 'SELECT 1 AS x FROM unr_welcome_claims WHERE email_hash = ?');
  P('unrClaimAdd', 'INSERT OR IGNORE INTO unr_welcome_claims (email_hash, granted_at) VALUES (?, ?)');
  P('accUnrChest', 'UPDATE accounts SET unr_chest_pending = 1, unr_chest_granted = 1 WHERE pid = ? AND deleted IS NULL');
  P('unrChestClaimHas', 'SELECT 1 AS x FROM unr_chest_claims WHERE email_hash = ?');
  P('unrChestClaimAdd', 'INSERT OR IGNORE INTO unr_chest_claims (email_hash, granted_at) VALUES (?, ?)');
  P('accRevive', "UPDATE accounts SET deleted = NULL, held = NULL, name = ?, pm_pref = 'everyone', self_muted = 0 WHERE pid = ?");
  // a write for a signed-in connection needs both: the account live (present, not a deletion mark) and its own session
  P('liveAcc', 'SELECT 1 AS x FROM accounts WHERE pid = ? AND deleted IS NULL');
  P('liveSess', 'SELECT 1 AS x FROM sessions WHERE token_hash = ? AND pid = ?');
  P('sessInsert', 'INSERT INTO sessions (token_hash, pid, created, expires) VALUES (?, ?, ?, ?)');
  P('sessGet', 'SELECT * FROM sessions WHERE token_hash = ?');
  P('sessDel', 'DELETE FROM sessions WHERE token_hash = ?');
  P('sessDelPid', 'DELETE FROM sessions WHERE pid = ?');
  P('codeGet', 'SELECT * FROM codes WHERE email_hash = ?');
  P('codePut', 'INSERT INTO codes (email_hash, code_hash, expires, attempts, sent_at) VALUES (?, ?, ?, 0, ?) ON CONFLICT(email_hash) DO UPDATE SET code_hash = excluded.code_hash, expires = excluded.expires, attempts = 0, sent_at = excluded.sent_at');
  P('codeAttempt', 'UPDATE codes SET attempts = attempts + 1 WHERE email_hash = ?');
  P('codeDel', 'DELETE FROM codes WHERE email_hash = ?');
  P('ctrGet', 'SELECT * FROM counters WHERE key = ?');
  P('ctrPut', 'INSERT INTO counters (key, n, window_start) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET n = excluded.n, window_start = excluded.window_start');
  P('ctrDel', 'DELETE FROM counters WHERE key = ?');
  P('blockAdd', 'INSERT OR IGNORE INTO blocks (owner, target, created) VALUES (?, ?, ?)');
  P('blockDel', 'DELETE FROM blocks WHERE owner = ? AND target = ?');
  P('blockList', 'SELECT target FROM blocks WHERE owner = ? ORDER BY created');
  P('blockAddAmbient', 'INSERT INTO blocks (owner, target, created, ambient) VALUES (?, ?, ?, ?) ON CONFLICT(owner, target) DO UPDATE SET ambient = excluded.ambient');
  P('msgInsertAmbient', "INSERT INTO messages (ts, ch, from_pid, from_name, to_pid, text, flags, ambient) VALUES (?, ?, ?, ?, NULL, ?, 'ambient', 1)");
  P('msgCampusAmbient', "SELECT * FROM messages WHERE ambient = 1 AND ch = 'campus' ORDER BY id DESC LIMIT ?");
  P('msgAmbientByPid', 'SELECT from_pid, from_name FROM messages WHERE from_pid = ? AND ambient = 1 ORDER BY id DESC LIMIT 1');
  P('reportInsertAmbient', 'INSERT INTO reports (ts, reporter_pid, reporter_ip_hash, target_pid, target_ip_hash, target_name, msg_id, reason, note, context, ambient) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  P('blockHas', 'SELECT 1 AS x FROM blocks WHERE owner = ? AND target = ?');
  P('msgInsert', 'INSERT INTO messages (ts, ch, from_pid, from_name, to_pid, text, flags) VALUES (?, ?, ?, ?, ?, ?, ?)');
  P('msgGet', 'SELECT * FROM messages WHERE id = ?');
  P('msgCampus', "SELECT * FROM messages WHERE ch = 'campus' ORDER BY id DESC LIMIT ?");
  P('msgPm', "SELECT * FROM messages WHERE ch = 'pm' AND (to_pid = ? OR from_pid = ?) ORDER BY id DESC LIMIT ?");
  P('msgContext', 'SELECT * FROM messages WHERE ch = ? AND id <= ? ORDER BY id DESC LIMIT ?');
  P('msgPmContext', "SELECT * FROM messages WHERE ch = 'pm' AND id <= ? AND ((from_pid = ? AND to_pid = ?) OR (from_pid = ? AND to_pid = ?)) ORDER BY id DESC LIMIT ?");
  P('reportInsert', 'INSERT INTO reports (ts, reporter_pid, reporter_ip_hash, target_pid, target_ip_hash, target_name, msg_id, reason, note, context) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  P('sanctionActive', 'SELECT * FROM sanctions WHERE kind = ? AND key = ? AND lifted IS NULL AND until > ? ORDER BY until DESC LIMIT 1');
  P('sanctionAdd', 'INSERT INTO sanctions (kind, key, until, reason, created) VALUES (?, ?, ?, ?, ?)');
  P('sanctionLift', 'UPDATE sanctions SET lifted = ? WHERE kind = ? AND key = ? AND lifted IS NULL');
  P('auditAdd', 'INSERT INTO audit (ts, actor, action, detail) VALUES (?, ?, ?, ?)');
  const markDecision = (acc, name) => markDecisionIn(store, q, db, acc, name);
  const store = {
    db, path, q, now,
    getSetting(k) { const r = q.getSetting.get(k); return r ? r.v : null; },
    setSetting(k, v) { if (v === null || v === undefined) q.delSetting.run(k); else q.setSetting.run(k, String(v), now()); },
    /** Bump the moderation sequence so a running server re-checks every connection within one poll. */
    bumpModSeq() { const n = Number(store.getSetting('mod_seq') || 0) + 1; store.setSetting('mod_seq', n); return n; },
    audit(actor, action, detail) { q.auditAdd.run(now(), actor, action, detail ? JSON.stringify(detail) : null); },

    /** Fixed-window counter. Returns the count after adding `add` (0 to only read). */
    counter(key, windowMs, add = 1) {
      const t = now();
      const r = q.ctrGet.get(key);
      let n = r && t - r.window_start < windowMs ? r.n : 0;
      const start = r && t - r.window_start < windowMs ? r.window_start : t;
      if (add) { n += add; q.ctrPut.run(key, n, start); }
      return n;
    },
    counterReset(key) { q.ctrDel.run(key); },

    activeSanction(kind, key) { return key ? q.sanctionActive.get(kind, key, now()) || null : null; },
    addSanction(kind, key, until, reason) { q.sanctionAdd.run(kind, key, until, reason ?? null, now()); store.bumpModSeq(); },
    liftSanction(kind, key) { const r = q.sanctionLift.run(now(), kind, key); store.bumpModSeq(); return Number(r.changes); },

    /**
     * Delete an account (cli.js delete-account, or the player's own "Delete my account"). One transaction. Removes the
     * sessions, the account's blocks (both directions), every chat line and private message it sent or received, its
     * pid on reports it filed, its report quota counter, and the account row itself. Kept: reports about it (they
     * hold copies of the reported lines until the retention purge) and its sanctions. While a mute or ban is active the
     * row stays as a mark (address hash, pid, last IP hash, the sanction; name replaced, `deleted` set), so deleting
     * cannot shake off a ban or mute: signing in again with the same address finds the mark (docs/SAFETY.md §12).
     * opts.hold(pid) -> true keeps the mark for something outside chat as well (the hunt: an excluded account's
     * exclusion survives like a mute; the caller passes the hunt's check, this file never reads the hunt's). A hold
     * that cannot be read keeps the mark (the safe side; the hunt's reconciliation releases it if nothing holds).
     * opts.live (the player's own request): the hash of the asking connection's session token; nothing is done unless
     * the account is live and that session exists.
     * -> null (no such account, or not live for opts.live) | {pid, kept, held, sessions, blocks, messages, reportsFiled}
     */
    deleteAccount(pid, actor = 'self', { hold = null, live = null } = {}) {
      const run = (sql, ...a) => Number(db.prepare(sql).run(...a).changes);
      // the write lock first: the account and its sanctions are read inside the transaction, so a ban written at the
      // same moment by the admin tool is either seen here or lands after the mark exists (review of #171, Astra)
      db.exec('BEGIN IMMEDIATE');
      try {
        const acc = q.accByPid.get(pid);
        if (!acc) { db.exec('ROLLBACK'); return null; }
        // the player's own request (live: its session's token hash, '' when it has none): only a live account with
        // that session; a deletion mark or a revoked session changes nothing
        if (live !== null && (!live || !q.liveAcc.get(pid) || !q.liveSess.get(live, pid))) { db.exec('ROLLBACK'); return null; }
        const t = now();
        let held = false;
        if (hold) { try { held = !!hold(pid); } catch { held = true; } }
        const sanctioned = !!(store.activeSanction('ban', pid) || store.activeSanction('mute', pid)) || held;
        const out = { pid, kept: sanctioned, held };
        out.sessions = run('DELETE FROM sessions WHERE pid = ?', pid);
        out.blocks = sanctioned ? run('DELETE FROM blocks WHERE owner = ?', pid) : run('DELETE FROM blocks WHERE owner = ? OR target = ?', pid, pid);
        out.messages = run('DELETE FROM messages WHERE ambient = 0 AND (from_pid = ? OR to_pid = ?)', pid, pid);
        out.reportsFiled = run('UPDATE reports SET reporter_pid = NULL, reporter_ip_hash = NULL WHERE reporter_pid = ?', pid);
        run('DELETE FROM counters WHERE key = ?', `report:a:${pid}`);
        // the mark keeps: address hash, pid, created, last IP hash (for ban-ip --pid), the sanction; blocks others made
        // of it stay while it lasts. It is retired when the sanction ends (retireMarks, hourly purge, or the next sign-in)
        if (sanctioned) run("UPDATE accounts SET name = 'Deleted account', deleted = ?, held = ?, last_seen = NULL, pm_pref = 'nobody', self_muted = 1, terms_version = NULL, terms_ts = NULL, unr_welcome_pending = 0, unr_chest_pending = 0 WHERE pid = ?", t, held ? 'hunt' : null, pid);
        else run('DELETE FROM accounts WHERE pid = ?', pid);
        q.auditAdd.run(t, actor, 'account_delete', JSON.stringify({ pid, kept: sanctioned }));
        store.bumpModSeq(); // inside the transaction: a committed deletion always tells the running server
        db.exec('COMMIT');
        return out;
      } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
    },

    /**
     * Deletion marks whose mute and ban have ended and that nothing else holds (or one pid): the row and the blocks
     * others made of it go. -> count
     */
    retireMarks(onlyPid = null) {
      // one write transaction for the eligibility read and both deletes: a sanction renewed by the tool at the same
      // moment is either seen here or written after the row is gone (review of #171, Astra round 2)
      db.exec('BEGIN IMMEDIATE');
      try {
        const t = now();
        const live = "SELECT key FROM sanctions WHERE kind IN ('ban', 'mute') AND lifted IS NULL AND until > ?";
        const rows = db.prepare(`SELECT pid FROM accounts WHERE deleted IS NOT NULL AND held IS NULL ${onlyPid ? 'AND pid = ?' : ''} AND pid NOT IN (${live})`)
          .all(...(onlyPid ? [onlyPid, t] : [t]));
        for (const r of rows) {
          db.prepare('DELETE FROM blocks WHERE target = ?').run(r.pid);
          db.prepare('DELETE FROM accounts WHERE pid = ? AND deleted IS NOT NULL').run(r.pid);
        }
        db.exec('COMMIT');
        return rows.length;
      } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
    },
    /**
     * Sign-in on a deletion mark, decided under the write lock: a banned mark stays exactly as it is ('banned'); one
     * under a live mute, or held (hunt exclusion), comes back as the same pid with `name` ('revived'); any other mark
     * is retired ('retired': the caller makes a new account). auth.js signs in through signIn below, which makes this
     * same decision and issues the session in the same transaction.
     */
    reviveOrRetire(pid, name) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const out = markDecision(q.accByPid.get(pid), name);
        db.exec('COMMIT');
        return out;
      } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
    },

    /**
     * Sign-in after a correct code, ONE write transaction (review of #171, issue #176 point 3): the account for the
     * address (made if none; a deletion mark revived, retired or refused as in reviveOrRetire), the ban check, the
     * accepted terms and the new session. A ban written by the admin tool lands either before (seen: 'banned', the mark
     * and everything else untouched, nothing written) or after the session exists (the ban deletes it).
     * a: {emailHash, name() -> generated name, ipHash, terms (string|null), tokenHash, sessionMs, unr (0|1, optional)}
     * -> {state:'banned'} | {state:'signed_in', row, event: 'new'|'revived'|null}
     */
    signIn(a) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const t = now();
        const pickAccountName = () => {
          const ok = (cand) => typeof cand === 'string' && cand && !q.accNameUsed.get(cand) && (!a.isFree || a.isFree(cand));
          let last = null;
          for (let i = 0; i < 64; i++) {
            const cand = a.name();
            last = cand;
            if (ok(cand)) return cand;
          }
          if (typeof a.fallbackNames === 'function') {
            for (const cand of a.fallbackNames()) {
              if (ok(cand)) return cand;
            }
          }
          return last;
        };
        let acc = q.accByEmail.get(a.emailHash) || q.accByUnrEmail.get(a.emailHash) || null;
        let event = null;
        if (acc && store.activeSanction('ban', acc.pid)) { db.exec('ROLLBACK'); return { state: 'banned' }; }
        if (acc && acc.deleted) {
          const d = markDecision(acc, pickAccountName());
          if (d === 'revived') event = 'revived'; else acc = null;
        }
        if (!acc) {
          const pid = newPid();
          q.accInsert.run(pid, a.emailHash, pickAccountName(), t, t, a.ipHash);
          acc = { pid };
          event = 'new';
        }
        if (typeof a.terms === 'string' && a.terms) q.accTerms.run(a.terms, t, acc.pid);
        const cur = q.accByPid.get(acc.pid);
        if (a.unr === 1) {
          const alreadyClaimed = !!q.unrClaimHas.get(a.emailHash);
          if (cur && !cur.unr_welcome_granted && !alreadyClaimed) {
            q.accUnrWelcome.run(acc.pid);
            q.unrClaimAdd.run(a.emailHash, t);
          } else {
            q.accUnr.run(1, acc.pid);
          }
          const chestClaimHash = cur?.unr_email_hash || a.emailHash;
          if (cur && !cur.unr_chest_granted && !q.unrChestClaimHas.get(chestClaimHash)) {
            q.accUnrChest.run(acc.pid);
            q.unrChestClaimAdd.run(chestClaimHash, t);
          }
        } else if (a.unr === 0) {
          // Preserve UNR verification if this account already linked a UNR e-mail earlier
          if (!cur?.unr_email_hash) q.accUnr.run(0, acc.pid);
          else if (!cur.unr_chest_granted && !q.unrChestClaimHas.get(cur.unr_email_hash)) {
            q.accUnrChest.run(acc.pid);
            q.unrChestClaimAdd.run(cur.unr_email_hash, t);
          }
        }
        q.sessInsert.run(a.tokenHash, acc.pid, t, t + a.sessionMs);
        const row = q.accByPid.get(acc.pid);
        db.exec('COMMIT');
        return { state: 'signed_in', row, event };
      } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
    },

    /**
     * Startup idempotent backfill for pre-existing UNR accounts (e.g. Connor Tucker):
     * - When unrOnly is true, upgrades legacy NULL `unr` rows on live accounts to 1 so flipping OPEN_SIGNUP=1 later
     *   never demotes existing UNR accounts.
     * - Grants the one-time Wolf Bucks welcome flag (`unr_welcome_pending = 1, unr_welcome_granted = 1`) once per
     *   UNR e-mail hash (recorded in `unr_welcome_claims` so deleting + re-registering never double-grants).
     */
    backfillUnrWelcome(unrOnly = false) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const t = now();
        if (unrOnly) {
          db.prepare('UPDATE accounts SET unr = 1 WHERE deleted IS NULL AND unr IS NULL').run();
        }
        const eligible = db.prepare('SELECT pid, email_hash, unr_email_hash FROM accounts WHERE deleted IS NULL AND unr = 1 AND unr_welcome_granted = 0').all();
        let granted = 0;
        for (const r of eligible) {
          const claimHash = r.unr_email_hash || r.email_hash;
          if (claimHash && q.unrClaimHas.get(claimHash)) {
            db.prepare('UPDATE accounts SET unr_welcome_granted = 1 WHERE pid = ?').run(r.pid);
            continue;
          }
          q.accUnrWelcome.run(r.pid);
          if (claimHash) q.unrClaimAdd.run(claimHash, t);
          granted++;
        }
        db.exec('COMMIT');
        return granted;
      } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
    },

    /**
     * Startup idempotent backfill for pre-existing UNR-verified accounts (retroactive UNR Verification Chest):
     * sets `unr_chest_pending = 1, unr_chest_granted = 1` once per UNR e-mail hash (recorded in `unr_chest_claims`
     * so deleting + re-registering never double-grants).
     */
    backfillUnrChest(unrOnly = false) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const t = now();
        if (unrOnly) {
          db.prepare('UPDATE accounts SET unr = 1 WHERE deleted IS NULL AND unr IS NULL').run();
        }
        const eligible = db.prepare('SELECT pid, email_hash, unr_email_hash FROM accounts WHERE deleted IS NULL AND unr = 1 AND unr_chest_granted = 0').all();
        let granted = 0;
        for (const r of eligible) {
          const claimHash = r.unr_email_hash || r.email_hash;
          if (claimHash && q.unrChestClaimHas.get(claimHash)) {
            db.prepare('UPDATE accounts SET unr_chest_granted = 1 WHERE pid = ?').run(r.pid);
            continue;
          }
          q.accUnrChest.run(r.pid);
          if (claimHash) q.unrChestClaimAdd.run(claimHash, t);
          granted++;
        }
        db.exec('COMMIT');
        return granted;
      } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
    },

    /**
     * Link a verified UNR e-mail hash onto an existing live signed-in account and grant the one-time Wolf Bucks
     * welcome flag if never granted before for this account or UNR address. Rejects if another live account already
     * owns the UNR e-mail or if that UNR address belongs to a banned account.
     */
    grantUnrVerification(pid, unrEmailHash, tokenHash) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (!pid || !tokenHash || !q.liveAcc.get(pid) || !q.liveSess.get(tokenHash, pid)) {
          db.exec('ROLLBACK');
          return { state: 'error', error: 'auth_required' };
        }
        const conflict = db.prepare(
          'SELECT pid FROM accounts WHERE (email_hash = ? OR unr_email_hash = ?) AND pid != ? LIMIT 1'
        ).get(unrEmailHash, unrEmailHash, pid);
        if (conflict) {
          db.exec('ROLLBACK');
          if (store.activeSanction('ban', conflict.pid)) return { state: 'error', error: 'banned' };
          return { state: 'error', error: 'unr_in_use' };
        }
        const cur = q.accByPid.get(pid);
        const t = now();
        const grantWelcome = !!(cur && !cur.unr_welcome_granted && !q.unrClaimHas.get(unrEmailHash));
        if (grantWelcome) {
          q.accUnrLinkWelcome.run(unrEmailHash, pid);
          q.unrClaimAdd.run(unrEmailHash, t);
        } else {
          q.accUnrLink.run(unrEmailHash, pid);
        }
        const grantChest = !!(cur && !cur.unr_chest_granted && !q.unrChestClaimHas.get(unrEmailHash));
        if (grantChest) {
          q.accUnrChest.run(pid);
          q.unrChestClaimAdd.run(unrEmailHash, t);
        }
        const row = q.accByPid.get(pid);
        db.exec('COMMIT');
        return { state: 'verified', row, welcomeGranted: grantWelcome, chestGranted: grantChest };
      } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
    },

    /** True if this live account has an unredeemed one-time UNR Wolf Bucks welcome bonus pending (for ECON lane). */
    hasUnrWelcomePending(pid) {
      if (typeof pid !== 'string') return false;
      const r = q.accByPid.get(pid);
      return !!(r && !r.deleted && r.unr_welcome_pending === 1);
    },

    /** Atomically consume the one-time UNR Wolf Bucks welcome flag for a live account (ECON lane calls once). -> boolean */
    redeemUnrWelcome(pid) {
      if (typeof pid !== 'string') return false;
      const r = db.prepare('UPDATE accounts SET unr_welcome_pending = 0 WHERE pid = ? AND deleted IS NULL AND unr_welcome_pending = 1').run(pid);
      return Number(r.changes) > 0;
    },

    /** True if this live account has an unredeemed one-time UNR Verification Chest pending (for ECON lane). */
    hasUnrChestPending(pid) {
      if (typeof pid !== 'string') return false;
      const r = q.accByPid.get(pid);
      return !!(r && !r.deleted && r.unr_chest_pending === 1);
    },

    /** Atomically consume the one-time UNR Verification Chest flag for a live account (ECON lane calls once). -> boolean */
    redeemUnrChest(pid) {
      if (typeof pid !== 'string') return false;
      const r = db.prepare('UPDATE accounts SET unr_chest_pending = 0 WHERE pid = ? AND deleted IS NULL AND unr_chest_pending = 1').run(pid);
      return Number(r.changes) > 0;
    },

    /**
     * A write on behalf of a signed-in connection (chat line, PM, settings, blocks, a report it files; issue #176
     * point 4): fn runs inside one write transaction only while the account is live (present, not a deletion mark) and
     * the connection's own session (tokenHash) still exists. A deletion or sign-out by the admin tool or another tab is
     * either seen here (nothing written: -> null) or happens after this write (and removes it with the account).
     * -> {value: fn()} | null
     */
    whileLive(pid, tokenHash, fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (!pid || !tokenHash || !q.liveAcc.get(pid) || !q.liveSess.get(tokenHash, pid)) { db.exec('ROLLBACK'); return null; }
        const value = fn();
        db.exec('COMMIT');
        return { value };
      } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
    },

    /** 'live' (an account), 'held' (a deletion mark something outside chat holds) or 'gone' (no row, or a mark kept
     * only for a sanction): what the hunt's record of this pid may keep (docs/SAFETY.md §12) */
    accountStatus(pid) {
      const r = q.accByPid.get(pid);
      return !r ? 'gone' : !r.deleted ? 'live' : r.held ? 'held' : 'gone';
    },
    /** pids of deletion marks held by something outside chat */
    heldMarks() { return db.prepare('SELECT pid FROM accounts WHERE deleted IS NOT NULL AND held IS NOT NULL').all().map((r) => r.pid); },
    /** the hold on a mark ends (hunt-include): it retires like any other mark once no sanction is left. -> changes */
    releaseMark(pid) {
      const n = Number(db.prepare('UPDATE accounts SET held = NULL WHERE pid = ? AND deleted IS NOT NULL AND held IS NOT NULL').run(pid).changes);
      if (n) store.bumpModSeq();
      return n;
    },
    /** account deletions in the audit after audit id `after`: [{id, pid}] (kept 365 days) */
    deletedPids(after = 0) {
      const out = [];
      for (const r of db.prepare("SELECT id, detail FROM audit WHERE id > ? AND action = 'account_delete' ORDER BY id").all(after)) {
        let pid = null; try { pid = JSON.parse(r.detail || '{}').pid; } catch { /* ignore */ }
        if (typeof pid === 'string') out.push({ id: Number(r.id), pid });
      }
      return out;
    },

    /** Delete everything older than `days` (chat log, reports, audit kept 365 d) and expired auth state. */
    purge(days) {
      const t = now();
      const cut = t - days * 86400000;
      const out = {};
      out.marks = store.retireMarks();
      out.messages = Number(db.prepare('DELETE FROM messages WHERE ts < ?').run(cut).changes);
      out.reports = Number(db.prepare('DELETE FROM reports WHERE ts < ?').run(cut).changes);
      out.codes = Number(db.prepare('DELETE FROM codes WHERE expires < ?').run(t).changes);
      out.sessions = Number(db.prepare('DELETE FROM sessions WHERE expires < ?').run(t).changes);
      out.counters = Number(db.prepare('DELETE FROM counters WHERE window_start < ?').run(t - 2 * 86400000).changes);
      out.sanctions = Number(db.prepare('DELETE FROM sanctions WHERE (until < ? OR lifted IS NOT NULL) AND created < ?').run(t, cut).changes);
      out.audit = Number(db.prepare('DELETE FROM audit WHERE ts < ?').run(t - 365 * 86400000).changes);
      return out;
    },
    close() { try { db.close(); } catch {} },
  };
  return store;
}

// a deletion mark at sign-in (under the caller's write lock): a ban keeps it untouched, a mute or a hold revives it with
// `name`, anything else retires it (the row and the blocks others made of it). A live account answers 'revived'.
function markDecisionIn(store, q, db, acc, name) {
  if (!acc) return 'gone';
  if (!acc.deleted) return 'revived';
  const pid = acc.pid;
  if (store.activeSanction('ban', pid)) return 'banned';
  if (acc.held || store.activeSanction('mute', pid)) { q.accRevive.run(name, pid); return 'revived'; }
  db.prepare('DELETE FROM blocks WHERE target = ?').run(pid);
  db.prepare('DELETE FROM accounts WHERE pid = ?').run(pid);
  return 'retired';
}

export function newPid() { return randomBytes(9).toString('base64url'); } // 12 chars, [A-Za-z0-9_-]
export const PID_RE = /^[A-Za-z0-9_-]{12}$/;
export function newToken() { return randomBytes(32).toString('base64url'); } // 43 chars
