// S2: free-text chat, private messages, sign-in and safety. Plugs into the presence hub (server/core, S1) through
// the contract in docs/PROTOCOL.md "Server module interface". Everything here is OFF unless CHAT_ENABLED / PM_ENABLED
// (env) or the admin tool (settings table, polled) switch it on. Message payloads: docs/SAFETY.md §Protocol.
import { randomBytes } from 'node:crypto';
import { NEARBY_CHAT_RADIUS, validWhisperTarget } from '../../shared/protocol.js';
import { bodyGender } from '../../shared/bodies.js';
import { chatConfig } from './config.js';
import { openStore, loadSecret, makeHasher, dataDir, PID_RE, PERMANENT } from './store.js';
import { createAuth, publicAccount } from './auth.js';
import { createMailer } from './mail.js';
import { cleanChatText, dupKey, loadFilter, normalizeText, codePointLength } from './text.js';
import { TERMS_VERSION } from '../../shared/chat-terms.js';
import { UNR_DOMAINS, studentPolicy, isUnrRow, createBadger } from './verified.js';

export const BANNER = 'Chat is logged; abuse gets you banned.';
export const REPORT_REASONS = ['harassment', 'hate', 'sexual', 'self_harm', 'spam', 'cheating', 'other'];
const PM_TYPES = ['pm', 'pm_pref'];
const AUTH_TYPES = ['auth_start', 'auth_code', 'auth_logout', 'terms_accept', 'account_delete', 'unr_verify_start', 'unr_verify_code'];
const MOD_TYPES = ['block', 'unblock', 'report'];
const RING = 20;
const CONN_BURST = 10, CONN_PER_S = 2;

export function createChat(hub, env = process.env, opts = {}) {
  const cfg = { ...chatConfig(env), ...(opts.cfg || {}) };
  const now = opts.now || Date.now;
  const log = (ev, data) => { try { hub.log?.(ev, data); } catch {} };
  const ownStore = !opts.store;
  const store = opts.store || openStore({ env, now });
  const secret = opts.secret || loadSecret(env, dataDir(env), { memory: store.path === ':memory:' });
  const hasher = makeHasher(secret);
  const filter = opts.filter || loadFilter(cfg.listFile);
  const mailer = opts.mailer || createMailer(env, (line) => console.log(line));
  const auth = createAuth({ store, hasher, cfg, mailer, log });
  // a loud line at start when sign-in would not reach a real mailbox (ported from PR #9, GAPS D4): with the dev sender
  // the code is only in this log; with AUTH_DEV_ECHO anyone can sign in as any address (never on a public server)
  function warnMail() {
    if (!(feat.chat || feat.pm || cfg.authEnabled)) return;
    if (cfg.devEcho) log('warn_auth_dev_echo', { msg: 'AUTH_DEV_ECHO is on: the code goes back to whoever asked. Never on a server real people use.' });
    else if (mailer.kind === 'dev') log('warn_mail_dev', { msg: 'MAIL_MODE=dev: sign-in codes are printed to this log, no mail is sent (docs/chat/MAIL-SETUP.md).' });
  }

  const byPid = new Map(); // pid -> Set(conn)
  const blockCache = new Map(); // pid -> Set(blocked pid)
  const chatBuckets = new Map(); // pid -> {tokens, t}
  const recent = new Map(); // pid -> [{key, ts}]
  const floods = new Map(); // pid -> [ts of rate refusals]
  const guestPids = new Map(); // a live guest connection's pid (playerPid) -> conn; dropped on leave
  let ambient = null; // server/ambient (launch): {sim, ...}, attached by createAmbient through attachAmbient()

  // ---- runtime switches: env default, admin override in the settings table ----
  let feat = readFeatures();
  let modSeq = store.getSetting('mod_seq');
  function readFeatures() {
    const o = (k, d) => { const v = store.getSetting(k); return v === '1' ? true : v === '0' ? false : d; };
    return { chat: o('chat_override', cfg.chatEnabled), pm: o('pm_override', cfg.pmEnabled), stream: o('stream_override', cfg.streamEnabled) && !!ambient };
  }
  // sign-in works while chat or PMs are on, or with AUTH_ENABLED alone (hunt: accounts for the standing, free text off)
  const accountsOn = (f = feat) => f.chat || f.pm || !!cfg.authEnabled;
  function features() {
    const out = { chat: feat.chat, pm: feat.pm, stream: feat.stream, auth: accountsOn() };
    if (cfg.openSignup) out.openSignup = true;
    // compact consent step (SIGNUP_COMPACT=1) only while sign-in is available; false (not left out) so the hub drops it
    if (cfg.signupCompact) out.signupCompact = accountsOn();
    return out;
  }

  function applyFeatures(next) {
    const pmChanged = next.pm !== feat.pm;
    feat = next;
    if (pmChanged) for (const c of signedInConns()) hub.refreshWhisperTarget?.(c);
  }
  function poll() {
    try {
      if (hub.year && reconciledYearRef !== hub.year) reconcileYear('start');
      const f = readFeatures();
      if (f.chat !== feat.chat || f.pm !== feat.pm || f.stream !== feat.stream) {
        const turnedOn = f.chat && !feat.chat;
        const accountsBack = accountsOn(f) && !accountsOn(feat);
        applyFeatures(f);
        log('features', f);
        hub.setFeatures(features());
        if (accountsBack) attachHeld();
        if (turnedOn) for (const c of signedInConns()) sendBanner(c);
        if (accountsBack) warnMail();
      }
      if (feat.pm) for (const c of signedInConns()) refreshSendPermission(c);
      const seq = store.getSetting('mod_seq');
      if (seq !== modSeq) { dropDeleted(); modSeq = seq; }
    } catch (e) { log('chat_poll_error', { error: String(e && e.message).slice(0, 120) }); }
  }
  function enforceBans() {
    for (const c of [...hub.conns.values()]) {
      const s = meta(c);
      if (isIpBanned(s.ipHash) || (s.account && store.activeSanction('ban', s.account.pid))) { log('kick_banned', { id: c.id }); hub.kick(c, 'banned'); }
    }
  }
  // every live sign-in is checked against its own session token whenever the moderation sequence moved (an account
  // deleted by the player or the admin tool, a ban, ...): a connection whose session is gone, belongs to another account
  // or to a deletion mark becomes a guest, with its per-account caches. Revived marks have new sessions only, so an
  // old one never comes back (review of #171, Astra)
  // per-account caches (rate, the last lines' normalized text, flood) of every account deleted since the last look, from
  // the audit rows: also for an account with no live socket, and for a pid already revived (review of #171, Astra round 2)
  let auditSeen = Number(store.db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM audit').get().n);
  function evictDeletedCaches() {
    const pids = new Set();
    let nextSeen = auditSeen;
    for (const r of store.deletedPids(auditSeen)) {
      nextSeen = Math.max(nextSeen, r.id);
      chatBuckets.delete(r.pid); recent.delete(r.pid); floods.delete(r.pid);
      pids.add(r.pid);
    }
    return { pids, nextSeen };
  }
  function dropDeleted() {
    enforceBans(); // a pending ban kicks first: its deleted sessions must not turn a banned socket into a guest (Neon, round 2)
    const { pids: gone, nextSeen } = evictDeletedCaches();
    blockCache.clear(); // blocks of or against a deleted account are gone from the table
    for (const c of [...signedInConns()]) {
      const s = c.meta.s2, pid = s.account.pid;
      const row = s.token ? auth.resolve(s.token) : null;
      if (row && row.pid === pid && !row.deleted) continue;
      const acc = store.q.accByPid.get(pid);
      const deleted = !acc || !!acc.deleted; // the account itself went, not only this session
      detach(c);
      if (!byPid.has(pid)) { chatBuckets.delete(pid); recent.delete(pid); floods.delete(pid); }
      signedOut(c, deleted ? { reason: 'deleted' } : {});
    }
    // the hunt, character profiles, and academic year forget the record of every account deleted since the last look
    // (by the player or the admin tool), after its live connections went back to guest state above (docs/SAFETY.md §12)
    for (const pid of gone) { huntForget(pid); profileForget(pid); yearForget(pid); snowForget(pid); }
    auditSeen = nextSeen;
  }
  function huntForget(pid) { try { hub.hunt?.accountGone?.(pid); } catch (e) { log('hunt_error', { where: 'accountGone', error: String(e && e.message).slice(0, 160) }); } }
  function profileForget(pid) {
    try {
      if (store.accountStatus(pid) === 'live') return;
      hub.profiles?.forget?.(pid);
    } catch (e) { log('profiles_error', { where: 'forget', error: String(e && e.message).slice(0, 160) }); }
  }
  function reconcileProfiles(where) {
    try {
      const r = hub.profiles?.reconcileWithChat?.(store);
      if (r?.forgotten?.length) log('profiles_reconcile', { where, accounts: r.forgotten.length });
      return r || null;
    } catch (e) { log('profiles_error', { where: `reconcile_${where}`, error: String(e && e.message).slice(0, 160) }); return null; }
  }
  function yearForget(pid) {
    try {
      if (store.accountStatus(pid) === 'live') return;
      hub.year?.forget?.(pid);
    } catch (e) { log('year_error', { where: 'forget', error: String(e && e.message).slice(0, 160) }); }
  }
  // the owner snow perk (snow_perks in year.sqlite) of a deleted account goes with it
  function snowForget(pid) {
    try {
      if (store.accountStatus(pid) === 'live') return false;
      return hub.snow?.forget?.(pid) === true;
    } catch (e) { log('snow_error', { where: 'forget', error: String(e && e.message).slice(0, 160) }); return false; }
  }
  let reconciledYearRef = null;
  function reconcileYear(where = 'reconcile') {
    const y = hub.year;
    if (!y || typeof y.forget !== 'function') return null;
    try {
      const cand = new Set();
      for (const d of store.deletedPids(0)) if (d && typeof d.pid === 'string') cand.add(d.pid);
      for (const r of store.db.prepare('SELECT pid FROM accounts WHERE deleted IS NOT NULL').all()) {
        if (r && typeof r.pid === 'string') cand.add(r.pid);
      }
      const forgotten = [];
      for (const pid of cand) {
        if (store.accountStatus(pid) === 'live') continue;
        snowForget(pid);
        if (y.forget(pid)) forgotten.push(pid);
      }
      if (forgotten.length) log('year_reconcile', { where, accounts: forgotten.length });
      return { forgotten };
    } catch (e) {
      log('year_error', { where: `reconcile_${where}`, error: String(e && e.message).slice(0, 160) });
      return null;
    } finally {
      reconciledYearRef = y;
    }
  }
  // the hunt's exclusion holds a deletion mark like a mute (the hunt answers; no hunt -> nothing holds)
  function huntHold(pid) { const h = hub.hunt; return typeof h?.excluded === 'function' ? !!h.excluded(pid) : false; }
  warnMail();
  const pollTimer = setInterval(poll, cfg.pollMs); pollTimer.unref?.();
  /** Forget rate/duplicate/flood state of accounts with no live connection (bounded memory over months). */
  function pruneIdle() {
    let n = 0;
    for (const m of [chatBuckets, recent, floods]) for (const pid of m.keys()) if (!byPid.has(pid)) { m.delete(pid); n++; }
    return n;
  }
  const purge = (where = 'purge') => {
    reconcileProfiles(where);
    reconcileYear(where);
    try { log('chat_purge', { ...store.purge(cfg.retentionDays), idle: pruneIdle() }); } catch (e) { log('chat_purge_error', { error: String(e && e.message).slice(0, 120) }); }
  };
  purge('start');
  const purgeTimer = setInterval(() => purge('purge'), 3600000); purgeTimer.unref?.();

  // ---- helpers ----
  function meta(conn) {
    conn.meta ||= {};
    if (!conn.meta.s2) conn.meta.s2 = { ipHash: hasher.ip(conn.ip || ''), account: null, tokenHash: null, token: null, ring: [], histIds: new Set(), bucket: { tokens: CONN_BURST, t: now() }, authBusy: false, guestPid: null, heldToken: null };
    return conn.meta.s2;
  }
  // ---- student & UNR status (server/chat/verified.js) ----
  // UNR-verified status (isUnrPid): live, unbanned account that proved @unr.edu / @nevada.unr.edu -> drives the
  // VERIFIED_BADGE=1 checkmark, the exclusive UNR outfit, and the one-time Wolf Bucks welcome flag.
  // Student status (studentPid): under OPEN_SIGNUP=1 any live, unbanned signed-in account may attend school
  // (STUDENT_GATE=1); with OPEN_SIGNUP=0 it keeps today's UNR-only rule.
  const policy = studentPolicy(cfg);
  const unrDomainsOnly = Array.isArray(cfg.allowedDomains) && cfg.allowedDomains.length > 0 && cfg.allowedDomains.every((d) => UNR_DOMAINS.includes(d));
  try { store.backfillUnrWelcome(unrDomainsOnly); } catch (e) { log('chat_backfill_error', { error: String(e && e.message).slice(0, 120) }); }
  try { store.backfillUnrChest(unrDomainsOnly); } catch (e) { log('chat_backfill_error', { error: String(e && e.message).slice(0, 120) }); }
  const isUnrPid = (pid) => typeof pid === 'string' && isUnrRow(store.q.accByPid.get(pid), policy) && !store.activeSanction('ban', pid);
  const isUnrConn = (conn) => !!conn?.meta?.s2?.account && isUnrPid(conn.meta.s2.account.pid);
  /** pid -> a live, unbanned student account (signed-in under OPEN_SIGNUP=1; UNR-verified under OPEN_SIGNUP=0). */
  const studentPid = (pid) => {
    if (typeof pid !== 'string') return false;
    if (cfg.openSignup) return !!store.q.liveAcc.get(pid) && !store.activeSanction('ban', pid);
    return isUnrPid(pid);
  };
  /** a signed-in connection whose account is a student now (the store decides; s.student only marks changes) */
  const studentConn = (conn) => !!conn?.meta?.s2?.account && studentPid(conn.meta.s2.account.pid);
  // VERIFIED_BADGE=1: chat, pm, history and auth frames get verified:true ONLY on UNR-verified accounts
  const badge = policy.badge ? createBadger(isUnrPid) : null;
  const send = (c, obj) => { try { hub.send(c, badge ? badge(obj) : obj); } catch {} };
  /** UNR verified on the name plate and person card (server/core/hub.js presenceJoin) */
  const verifiedFor = (conn) => !!badge && isUnrConn(conn);
  const studentHooks = [];
  const eventHooks = [];
  function emitEvent(ev, data) { if (!eventHooks.length) return; for (const fn of [...eventHooks]) { try { fn(ev, data); } catch {} } }
  /** the player's own status frame; sent only while STUDENT_GATE=1 (the client then shows the Visitor state) */
  function sendStudent(conn) { if (policy.gate && hub.conns.get(conn.id) === conn) send(conn, { t: 'student', gate: true, student: studentConn(conn) }); }
  /**
   * The connection's student status after attach/detach: on a change, tell the client and other modules. Only a live
   * connection (welcomed, in hub.conns) is told: during hello the player has no id yet and gets its status after
   * welcome (onJoin below; other modules ask isStudent at join), and a connection that left is gone for everyone.
   * -> whether the status changed
   */
  function setStudent(conn) {
    const s = meta(conn);
    const next = !!s.account && studentPid(s.account.pid);
    if (!!s.student === next) return false; // a new connection starts as a visitor (the join-time frame says so)
    s.student = next;
    if (hub.conns.get(conn.id) !== conn) return true;
    sendStudent(conn);
    for (const fn of studentHooks) { try { fn(conn, { student: next }); } catch (e) { log('chat_error', { where: 'student_hook', error: String(e && e.message).slice(0, 160) }); } }
    return true;
  }
  function setUnr(conn) {
    const s = meta(conn);
    const next = !!s.account && isUnrPid(s.account.pid);
    if (!!s.unr === next) return false;
    s.unr = next;
    return true;
  }
  /**
   * hub.auth: the one place other server modules ask "is this player a student / UNR-verified?" (CLASS, PLAY, ECON).
   *   isStudent(connOrPid)       live signed-in student (any e-mail under OPEN_SIGNUP=1; UNR-only when OFF).
   *   isUnr(connOrPid)           live UNR-verified account (@unr.edu / @nevada.unr.edu).
   *   hasUnrWelcomePending(pid)  true while this account has an unredeemed one-time UNR Wolf Bucks welcome flag.
   *   redeemUnrWelcome(pid)      atomically consumes the one-time UNR Wolf Bucks welcome flag (returns boolean).
   *   gate                       STUDENT_GATE=1
   *   openSignup                 OPEN_SIGNUP=1
   *   signupCompact              SIGNUP_COMPACT=1 (compact consent step; advertised in features while sign-in is available)
   *   canStudy(conn)             !gate || isStudent(conn): quests, classes, credits, Declare and the academic record
   *   onChange(fn)               fn(conn, {student}) when a live connection's student status changes.
   */
  hub.auth = {
    isStudent(x) { return x && typeof x === 'object' ? studentConn(x) : studentPid(x); },
    isUnr(x) { return x && typeof x === 'object' ? isUnrConn(x) : isUnrPid(x); },
    hasUnrWelcomePending(pid) { return store.hasUnrWelcomePending(pid); },
    redeemUnrWelcome(pid) { return store.redeemUnrWelcome(pid); },
    hasUnrChestPending(pid) { return store.hasUnrChestPending(pid); },
    redeemUnrChest(pid) { return store.redeemUnrChest(pid); },
    get gate() { return policy.gate; },
    get openSignup() { return !!cfg.openSignup; },
    get signupCompact() { return !!cfg.signupCompact; },
    canStudy(conn) { return !policy.gate || studentConn(conn); },
    onChange(fn) { studentHooks.push(fn); return () => { const i = studentHooks.indexOf(fn); if (i >= 0) studentHooks.splice(i, 1); }; },
  };
  // the status frame after core's welcome (a guest too: a guest is a visitor)
  const offJoin = policy.gate ? hub.onJoin?.((conn) => { if (realConn(conn)) sendStudent(conn); }) : null;
  // back in guest state (own sign-out, a session revoked, an account deleted): the client drops its account's block
  // list on signed_out, so the guest blocks this connection still holds go with it, in the guests' shape (issue #176)
  function signedOut(c, extra = {}) {
    send(c, { t: 'auth', state: 'signed_out', ...extra });
    send(c, { t: 'blocked', ids: [...(meta(c).guestBlocks || [])] });
  }
  /**
   * A write for a signed-in connection (issue #176 point 4): fn runs in one write transaction only while the account is
   * live and this connection's session exists (store.whileLive). Otherwise nothing is written and every connection is
   * checked again now, bans first (dropDeleted). -> {value} | null
   */
  function asAccount(conn, fn) {
    const s = meta(conn);
    const res = s.account && s.token ? store.whileLive(s.account.pid, hasher.token(s.token), fn) : null;
    if (!res) { dropDeleted(); return null; }
    return res;
  }
  const err = (c, code, ref, extra) => send(c, { t: 'err', code, ref, ...extra });
  function* signedInConns() { for (const c of hub.conns.values()) if (c.meta?.s2?.account) yield c; }
  function isIpBanned(ipHash) { return !!store.activeSanction('ipban', ipHash); }
  function take(bucket, burst, perS) {
    const t = now();
    bucket.tokens = Math.min(burst, bucket.tokens + ((t - bucket.t) / 1000) * perS);
    bucket.t = t;
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  }
  function blocksOf(pid) {
    let s = blockCache.get(pid);
    if (!s) { s = new Set(store.q.blockList.all(pid).map((r) => r.target)); blockCache.set(pid, s); }
    return s;
  }
  // ---- ambient players (launch) ----
  // the sim: from createAmbient (attachAmbient) or, earlier, the one core put on hub.sim before loading chat
  const simRef = () => ambient?.sim || hub.sim || null;
  const isAmbientId = (id) => { try { return !!simRef()?.isAmbient?.(id); } catch { return false; } };
  const realConn = (c) => !isAmbientId(c.id);
  const botById = (id) => { try { return isAmbientId(id) ? simRef().get(id) || null : null; } catch { return null; } };
  /** an ambient player's pid: online now, or seen in the stored ambient lines -> {pid, name} | null */
  function ambientByPid(pid) {
    if (typeof pid !== 'string') return null;
    try { const b = simRef()?.byPid?.(pid); if (b) return { pid: b.pid, name: b.name }; } catch { /* sim gone */ }
    const r = store.q.msgAmbientByPid.get(pid);
    return r ? { pid: r.from_pid, name: r.from_name } : null;
  }
  // the ring holds what this connection was shown: up to a full history reply (final review, Grok), at least RING lines
  function pushRing(c, line) { const r = meta(c).ring; r.push(line); while (r.length > Math.max(RING, cfg.historyLen)) r.shift(); }
  /**
   * A player's id for block/unblock/pm by playerId: the account's pid, or for a guest a per-connection pid of the same
   * form as an ambient player's (random, 12 chars, never stored as an account). Every player then answers block and
   * unblock the same way, so the answer does not tell a guest from an ambient player (launch review, Neon H2).
   */
  function playerPid(c) {
    const s = meta(c);
    if (s.account) return s.account.pid;
    if (!s.guestPid) { let p; do p = randomBytes(9).toString('base64url'); while (byPid.has(p) || guestPids.has(p)); s.guestPid = p; guestPids.set(p, c); }
    return s.guestPid;
  }
  function sendBanner(c) { send(c, { t: 'sys', text: BANNER }); }

  function whisperTargetFor(conn, viewer) {
    const s = conn.meta?.s2;
    if (!feat.pm || s?.account?.pmPref !== 'everyone' || hub.conns.get(conn.id) !== conn) return null;
    const v = viewer?.meta?.s2;
    if (!v?.account || !canViewWhisperTargets(v.account.pid) || v.account.pid === s.account.pid ||
        blocksOf(v.account.pid).has(s.account.pid) || blocksOf(s.account.pid).has(v.account.pid)) return null;
    // The hub forgets this viewer's address on withdrawal. Reappearance always gets fresh entropy.
    return viewer.visibleWhisperTargets?.get(conn.id) || 'w_' + randomBytes(18).toString('base64url');
  }

  function refreshPersonalView(conn) {
    if (feat.pm && conn.showWhisperTargets) hub.refreshWhisperView?.(conn, hub.conns.values());
  }

  function pmAgeRetryS(pid) {
    if (!cfg.openSignup || cfg.pmNewAccountMs <= 0) return 0;
    if (isUnrPid(pid)) return 0;
    const row = store.q.accByPid.get(pid);
    if (!row || row.deleted) return 0;
    const age = now() - Number(row.created || 0);
    if (age >= cfg.pmNewAccountMs) return 0;
    return Math.max(1, Math.ceil((cfg.pmNewAccountMs - age) / 1000));
  }

  function canViewWhisperTargets(pid) {
    return !!pid && !muteOf(pid) && !store.activeSanction('ban', pid) && pmAgeRetryS(pid) === 0;
  }

  function refreshSendPermission(conn) {
    if (!conn.showWhisperTargets) return;
    const s = meta(conn), pid = s.account?.pid;
    const allowed = canViewWhisperTargets(pid);
    if (s.canViewWhisperTargets === allowed) return;
    s.canViewWhisperTargets = allowed;
    refreshPersonalView(conn);
  }

  // Single-session enforcement (newest-wins): when an account attaches to a connection, retire any older live
  // socket for that pid first so presence, chat, PM, hunt, year, and future modules see at most one live session.
  function replaceOlderSessions(pid, conn) {
    const existing = byPid.get(pid);
    if (!existing || !existing.size) return;
    for (const old of [...existing]) {
      if (old === conn) continue;
      const sameTab = !!(old.tabId && conn.tabId && old.tabId === conn.tabId);
      log(sameTab ? 'session_reconnect_replace' : 'session_replaced', { pid, oldId: old.id, newId: conn.id });
      if (typeof hub.replaceSession === 'function') {
        hub.replaceSession(old, { sameTab });
        if (byPid.get(pid)?.has(old)) detach(old);
      } else {
        old.replaced = true;
        if (!sameTab) hub.send(old, { t: 'session_replaced' });
        hub.kick(old, sameTab ? 'reconnect' : 'session_replaced');
        detach(old);
      }
    }
  }

  function attach(conn, row) {
    replaceOlderSessions(row.pid, conn);
    const s = meta(conn);
    // lines seen under another account (or as a guest) never travel into this account's reports
    if (s.ringPid !== row.pid) { s.ring = []; s.histIds = new Set(); s.ringPid = row.pid; }
    s.account = publicAccount(row, policy);
    conn.account = { id: row.pid, pid: row.pid, displayName: row.name };
    if (!byPid.has(row.pid)) byPid.set(row.pid, new Set());
    byPid.get(row.pid).add(conn);
    store.q.accSeen.run(now(), s.ipHash, row.pid);
    // before the rename: the rename's join frames already carry the badge
    setStudent(conn);
    const unrChanged = setUnr(conn);
    // the account's stored generated name (no free-text names). A live connection is renamed through the hub so the
    // name registry and other players are updated; before welcome, core picks it up from conn.account.displayName.
    const previousName = conn.name;
    let renamed = false;
    try { renamed = hub.rename?.(conn, row.name) === true; } catch { renamed = false; }
    if (!renamed && conn.phase !== 'live') conn.name = row.name;
    if (conn.name === previousName && feat.pm && s.account.pmPref === 'everyone') hub.refreshWhisperTarget?.(conn);
    refreshSendPermission(conn);
    // the badge appears for everyone who sees this player: the rename sent the join frame again only if the name changed
    if (badge && unrChanged && (!renamed || conn.name === previousName)) hub.refreshPresence?.(conn);
    huntAccount(conn);
    emitEvent('auth', { conn, pid: row.pid, unr: isUnrRow(row, policy), created: Number(row.created || 0) });
  }
  // the hunt module switches the connection's holder (guest bag -> account, merging the bag once; and back on sign-out)
  function huntAccount(conn) { try { hub.hunt?.onAccount?.(conn); } catch (e) { log('hunt_error', { where: 'onAccount', error: String(e && e.message).slice(0, 160) }); } }
  function detach(conn) {
    const s = meta(conn);
    if (!s.account) return;
    const pid = s.account.pid;
    const set = byPid.get(pid);
    if (set) set.delete(conn);
    s.account = null; s.token = null; s.ring = []; s.histIds = new Set(); s.ringPid = null;
    conn.account = null;
    hub.refreshWhisperTarget?.(conn);
    refreshSendPermission(conn);
    if (!set?.size) { byPid.delete(pid); blockCache.delete(pid); }
    setStudent(conn);
    const unrChanged = setUnr(conn);
    if (badge && unrChanged) hub.refreshPresence?.(conn); // the badge goes
    huntAccount(conn);
    try { hub.onSignOut?.(conn); } catch (e) { log('profiles_error', { where: 'onSignOut', error: String(e && e.message).slice(0, 160) }); }
    if (!conn.closing && !conn.closed) emitEvent('sign_out', { conn });
  }
  function displayNameOf(conn, fallback) {
    return typeof conn?.name === 'string' && conn.name ? conn.name : fallback;
  }
  function profileNameOf(pid, fallback) {
    if (typeof pid !== 'string') return fallback;
    if (store.accountStatus(pid) !== 'live') return fallback;
    const live = byPid.get(pid);
    if (live) {
      for (const c of live) if (typeof c.name === 'string' && c.name) return c.name;
    }
    if (!hub.onboardEnabled) return fallback;
    try {
      const saved = hub.profiles?.get?.(pid);
      if (saved?.name) return saved.name;
    } catch { /* ignore */ }
    return fallback;
  }
  function welcomeAccount(c, withToken, extra = null) {
    const s = meta(c);
    if (!s.account) return;
    const a = { ...s.account, name: displayNameOf(c, s.account.name) };
    // when the session ends, on the server's clock: the page keeps it with the token, and a later visit after it does not
    // show the account's progress before the server's answer (src/net/link.js hasStoredSession, src/onboard/owner.js)
    const se = auth.sessionEnds?.(withToken || s.token);
    const ends = se ? { sessionEnds: se.ends, serverNow: se.now } : {};
    send(c, { t: 'auth', state: 'signed_in', ...(withToken ? { token: withToken } : {}), ...(extra || {}), ...ends, account: a });
    send(c, { t: 'blocked', ids: [...blocksOf(a.pid)] });
    if (feat.chat) sendBanner(c);
  }
  // chat or PMs came back on: attach the sessions held since hello (onHello, chat and PMs off)
  function attachHeld() {
    for (const c of [...hub.conns.values()]) {
      const s = c.meta?.s2;
      if (!s || !s.heldToken || s.account) continue;
      const token = s.heldToken; s.heldToken = null;
      const row = auth.resolve(token);
      if (!row) { signedOut(c); continue; }
      if (store.activeSanction('ban', row.pid)) { log('kick_banned', { id: c.id }); hub.kick(c, 'banned'); continue; }
      s.token = token;
      attach(c, row);
      welcomeAccount(c, null);
    }
  }
  function refreshAccount(pid) {
    const row = store.q.accByPid.get(pid);
    if (!row || row.deleted) return; // deleted a moment ago: the poll signs its connections out
    for (const c of byPid.get(pid) || []) {
      const s = meta(c);
      const changed = s.account.pmPref !== row.pm_pref;
      s.account = publicAccount(row, policy);
      if (changed) hub.refreshWhisperTarget?.(c);
      send(c, { t: 'pref', pmPref: row.pm_pref, selfMuted: !!row.self_muted });
    }
  }
  function muteOf(pid) { return store.activeSanction('mute', pid); }
  function chatLine(row, fromConnId) {
    return row.ch === 'pm'
      ? { t: 'pm', id: Number(row.id), from: { pid: row.from_pid, name: row.from_name }, to: { pid: row.to_pid, name: row.to_name || null }, text: row.text, ts: Number(row.ts) }
      : { t: 'chat', ch: row.ch, id: Number(row.id), from: { id: fromConnId ?? null, pid: row.from_pid, name: row.from_name }, text: row.text, ts: Number(row.ts) };
  }

  /** Common gate for chat and pm text: account, mute, rate, text cleaning, duplicates. -> {text, flags} | null */
  function gateText(conn, msg, ref) {
    const s = meta(conn);
    if (!s.account) { err(conn, 'auth_required', ref); return null; }
    // writing needs the current terms accepted (an account made before them, or before a new version, is asked again;
    // the client shows the terms and answers with terms_accept)
    if (s.account.terms !== TERMS_VERSION) { err(conn, 'terms_required', ref); return null; }
    const pid = s.account.pid;
    const m = muteOf(pid);
    if (m) { err(conn, 'muted', ref, { until: m.until >= PERMANENT ? null : Number(m.until) }); return null; }
    let b = chatBuckets.get(pid);
    if (!b) { b = { tokens: cfg.rateBurst, t: now() }; chatBuckets.set(pid, b); }
    if (!take(b, cfg.rateBurst, cfg.ratePerS)) {
      const list = (floods.get(pid) || []).filter((t) => now() - t < 60000);
      list.push(now()); floods.set(pid, list);
      if (list.length >= cfg.floodMuteAfter) {
        // only for a live account with this connection's session (as every account write, issue #176 point 4): a line
        // in flight after a deletion writes no mute and no audit row for the deleted pid; asAccount signed it out
        const muted = asAccount(conn, () => { store.addSanction('mute', pid, now() + cfg.floodMuteMs, 'auto: flood'); store.audit('server', 'auto_mute', { pid, minutes: cfg.floodMuteMs / 60000 }); return true; });
        floods.delete(pid);
        if (!muted) return null;
        for (const c of byPid.get(pid) || []) refreshSendPermission(c);
        log('auto_mute', { pid });
        err(conn, 'muted', ref, { until: now() + cfg.floodMuteMs });
        return null;
      }
      err(conn, 'rate', ref); return null;
    }
    const c = cleanChatText(msg.text, { filter });
    if (!c.ok) { err(conn, c.code, ref); return null; }
    const key = dupKey(c.text);
    const rec = (recent.get(pid) || []).filter((r) => now() - r.ts < cfg.dupWindowMs);
    recent.set(pid, rec);
    if (rec.some((r) => r.key === key)) { err(conn, 'duplicate', ref); return null; }
    c.commit = () => { rec.push({ key, ts: now() }); if (rec.length > 3) rec.shift(); };
    return c;
  }

  // ---- message handlers ----
  function onChat(conn, msg) {
    if (msg.ch !== 'campus' && msg.ch !== 'near') return err(conn, 'invalid', 'chat');
    const c = gateText(conn, msg, 'chat');
    if (!c) return;
    const a = meta(conn).account;
    const fromName = displayNameOf(conn, a.name);
    const ts = now();
    const w = asAccount(conn, () => store.q.msgInsert.run(ts, msg.ch, a.pid, fromName, null, c.text, c.flags.join(',')));
    if (!w) return; // deleted or signed out meanwhile: nothing stored, nothing sent
    c.commit();
    emitEvent('chat', { conn, ch: msg.ch, text: c.text });
    const r = w.value;
    const out = { t: 'chat', ch: msg.ch, id: Number(r.lastInsertRowid), from: { id: conn.id, pid: a.pid, name: fromName }, text: c.text, ts };
    log('chat', { ambient: false, ch: msg.ch, id: out.id });
    let targets;
    if (msg.ch === 'campus') targets = [...signedInConns()];
    else {
      const set = new Set([conn]);
      for (const n of hub.nearby(conn, NEARBY_CHAT_RADIUS) || []) if (n?.meta?.s2?.account) set.add(n);
      targets = [...set];
    }
    for (const t of targets) {
      const ta = t.meta?.s2?.account;
      if (!ta) continue;
      if (t !== conn && ta.pid !== a.pid) {
        if (ta.selfMuted) continue;
        if (blocksOf(ta.pid).has(a.pid)) continue;
      }
      send(t, out); pushRing(t, out);
    }
  }

  function resolveTarget(msg) {
    if (typeof msg.to === 'string' && PID_RE.test(msg.to)) return msg.to;
    if (Number.isInteger(msg.playerId)) {
      const bot = botById(msg.playerId);
      if (bot) return bot.pid;
      const c = hub.conns.get(msg.playerId); return c ? playerPid(c) : null;
    }
    return null;
  }

  function onPm(conn, msg) {
    const s = meta(conn);
    if (!s.account) return err(conn, 'auth_required', 'pm');
    const waitS = pmAgeRetryS(s.account.pid);
    if (waitS > 0) return err(conn, 'pm_new_account', 'pm', { retryS: waitS });
    const address = msg.whisperTarget;
    let recipient = null;
    if (validWhisperTarget(address) && conn.visibleWhisperTargets) {
      for (const [id, current] of conn.visibleWhisperTargets) {
        if (current === address) { recipient = hub.conns.get(id); break; }
      }
    }
    const to = address === undefined ? resolveTarget(msg) : recipient?.meta?.s2?.account?.pid;
    if (to && to === s.account.pid) return err(conn, 'invalid', 'pm');
    if (to && blocksOf(s.account.pid).has(to)) return err(conn, 'you_blocked', 'pm'); // the sender's own list
    // text first (mute, rate, empty, too long, duplicate): every receiver answers these the same way, so an
    // empty or invalid PM cannot probe whether the receiver blocked you or refuses PMs
    const c = gateText(conn, msg, 'pm');
    if (!c) return;
    const target = to ? store.q.accByPid.get(to) : null;
    // one neutral code for unknown account, 'nobody' preference, blocked by the receiver, banned receiver:
    // the sender cannot tell which (no block disclosure)
    const refused = (tg) => !tg || tg.deleted || tg.pm_pref !== 'everyone' || store.q.blockHas.get(to, s.account.pid) || store.activeSanction('ban', to);
    if (refused(target)) return err(conn, 'pm_refused', 'pm');
    const ts = now();
    const fromName = displayNameOf(conn, s.account.name);
    // stored only while the sender is live with its session AND the receiver still takes it, in one write: a receiver
    // deleted (or blocking, refusing, banned) since the check above gets no row (issue #176 point 4)
    const w = asAccount(conn, () => {
      const tg = store.q.accByPid.get(to);
      if (refused(tg)) return null;
      return { r: store.q.msgInsert.run(ts, 'pm', s.account.pid, fromName, to, c.text, c.flags.join(',')), name: tg.name };
    });
    if (!w) return;
    if (!w.value) return err(conn, 'pm_refused', 'pm');
    c.commit();
    emitEvent('pm', { conn });
    const r = w.value.r;
    const toName = profileNameOf(to, w.value.name);
    const out = { t: 'pm', id: Number(r.lastInsertRowid), from: { pid: s.account.pid, name: fromName }, to: { pid: to, name: toName }, text: c.text, ts };
    const deliver = new Set([...(byPid.get(to) || []), ...(byPid.get(s.account.pid) || [])]);
    for (const t of deliver) {
      if (t !== conn && hub.conns.get(t.id) !== t) continue;
      // Associate a live window only for this message's participants. An incoming
      // message can repeat the sender address already visible to this recipient.
      const peerAddress = t === conn ? (recipient && address)
        : t.meta?.s2?.account?.pid === to && t.visibleWhisperTargets?.get(conn.id);
      // the sender's own request id goes back to the sending socket only: a client that wrote to a live player id
      // learns which account received it without guessing (review of #171, Astra)
      const ref = t === conn && typeof msg.ref === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(msg.ref) ? msg.ref : null;
      const line = peerAddress ? { ...out, whisperTarget: peerAddress } : out;
      send(t, ref ? { ...line, ref } : line);
      pushRing(t, out);
    }
  }

  function onBlock(conn, msg, on) {
    const s = meta(conn);
    const ref = on ? 'block' : 'unblock';
    // guests (launch): while the stream is on they see ambient lines, so they may hide a speaker; kept on this
    // connection only (nothing stored for a guest)
    if (!s.account && !feat.stream) return err(conn, 'auth_required', ref);
    const target = typeof msg.id === 'string' && PID_RE.test(msg.id) ? msg.id : resolveTarget({ playerId: msg.playerId });
    if (!target || target === playerPid(conn)) return err(conn, 'invalid', ref);
    const amb = ambientByPid(target) ? 1 : 0;
    if (!s.account) {
      const set = (s.guestBlocks ||= new Set());
      if (on) { if (set.size >= cfg.maxBlocks) return err(conn, 'limit', ref); set.add(target); } else set.delete(target);
      log(ref, { guest: true, ambient: !!amb });
      return send(conn, { t: 'blocked', ids: [...set] });
    }
    const set = blocksOf(s.account.pid);
    if (on && set.size >= cfg.maxBlocks) return err(conn, 'limit', ref);
    const pid = s.account.pid;
    if (!asAccount(conn, () => (on ? store.q.blockAddAmbient.run(pid, target, now(), amb) : store.q.blockDel.run(pid, target)))) return;
    if (on) set.add(target); else set.delete(target);
    if (amb) log(ref, { ambient: true });
    for (const c of byPid.get(s.account.pid) || []) {
      send(c, { t: 'blocked', ids: [...set] });
      if (feat.pm) hub.refreshWhisperView?.(c, byPid.get(target) || []);
    }
    if (feat.pm) for (const viewer of byPid.get(target) || []) {
      hub.refreshWhisperView?.(viewer, byPid.get(s.account.pid) || []);
    }
  }

  function onReport(conn, msg) {
    const s = meta(conn);
    if (!REPORT_REASONS.includes(msg.reason)) return err(conn, 'invalid', 'report');
    const hasMsg = Number.isInteger(msg.msgId) && msg.msgId > 0;
    const hasPlayer = Number.isInteger(msg.playerId) && msg.playerId >= 0;
    const hasPid = typeof msg.pid === 'string' && PID_RE.test(msg.pid);
    if (!hasMsg && !hasPlayer && !hasPid) return err(conn, 'invalid', 'report');
    // guests may report a player they see (playerId) and, while the stream is on, a line they were shown (msgId,
    // checked against the lines this connection received); pids need an account (a guest could only probe ids)
    if (!s.account && (hasPid || (hasMsg && !feat.stream))) return err(conn, 'auth_required', 'report');
    const me = s.account?.pid || null;
    // quota per IP and per account (signing out and in again, or a second account, gives no fresh quota);
    // every attempt counts, also the ones that end in not_found (no free id probing)
    const keys = [`report:ip:${s.ipHash}`, ...(me ? [`report:a:${me}`] : [])];
    if (keys.some((k) => store.counter(k, 3600000, 0) >= cfg.reportsPerHour)) return err(conn, 'rate', 'report');
    // an account's quota counter and its report carry its pid: written only while it is live (issue #176 point 4)
    const bump = () => { for (const k of keys) store.counter(k, 3600000, 1); };
    if (!me) bump(); else if (!asAccount(conn, bump)) return;

    // the target is ONE account: a message's author, a pid, or the account behind a player id. Ids that name
    // different accounts are refused, and the IP hash always comes from that same account (never from an
    // unrelated socket), so `cli.js ban-ip --report` cannot be pointed at a bystander.
    let targetPid = null, targetName = null, targetIp = null, around = [], amb = false, pidGuest = null;
    if (hasMsg) {
      const row = store.q.msgGet.get(msg.msgId);
      // shown live (the ring) or in this connection's latest history reply (histIds; review confirm, Neon/Grok)
      const inRing = row && (s.ring.some((l) => l.id === Number(row.id)) || s.histIds.has(Number(row.id)));
      const visible = row && (s.account ? row.ch === 'campus' || inRing || (row.ch === 'pm' && (row.to_pid === me || row.from_pid === me)) : inRing);
      if (!visible) return err(conn, 'not_found', 'report');
      targetPid = row.from_pid; targetName = row.from_name; amb = !!row.ambient;
      const ctx = row.ch === 'pm'
        ? store.q.msgPmContext.all(row.id, row.from_pid, row.to_pid, row.to_pid, row.from_pid, RING)
        : row.ch === 'campus' ? store.q.msgContext.all('campus', row.id, RING) : [row];
      around = ctx.reverse().map((r) => ({ id: Number(r.id), ch: r.ch, from: r.from_pid, name: r.from_name, to: r.to_pid, text: r.text, ts: Number(r.ts) }));
    }
    if (hasPid) {
      if (targetPid && targetPid !== msg.pid) return err(conn, 'invalid', 'report');
      const acc = store.q.accByPid.get(msg.pid);
      const bot = acc ? null : ambientByPid(msg.pid);
      // a live guest's pid (learnt from a block answer) is found like an ambient player's: same answer (Neon H2)
      const guest = acc || bot ? null : guestPids.get(msg.pid);
      const guestLive = guest && hub.conns.get(guest.id) === guest && !guest.meta?.s2?.account;
      if (!acc && !bot && !guestLive) return err(conn, 'not_found', 'report');
      if (bot) { targetPid = bot.pid; targetName ||= bot.name; amb = true; }
      else if (acc) { targetPid = acc.pid; targetName ||= profileNameOf(acc.pid, acc.name); }
      else { if (targetPid || guest === conn) return err(conn, 'invalid', 'report'); pidGuest = guest; targetName = guest.name; targetIp = meta(guest).ipHash; }
    }
    const bot = hasPlayer ? botById(msg.playerId) : null;
    if (bot) {
      // an ambient player: same answers as for a player on a socket; no IP exists for it
      if ((targetPid && targetPid !== bot.pid) || pidGuest) return err(conn, 'invalid', 'report');
      targetPid = bot.pid; targetName = bot.name; amb = true;
    } else if (hasPlayer) {
      const c = hub.conns.get(msg.playerId);
      const cPid = c?.meta?.s2?.account?.pid || null;
      if (pidGuest) {
        if (c && c !== pidGuest) return err(conn, 'invalid', 'report'); // a pid and a player id that are not the same player
      } else if (targetPid) {
        if (c && cPid !== targetPid) return err(conn, 'invalid', 'report'); // a different account is on that socket now
        if (c) targetIp = meta(c).ipHash; // that account's own live socket; if it left, the stored last IP below
      } else {
        if (!c) return err(conn, 'not_found', 'report');
        targetPid = cPid;
        targetName = cPid && store.accountStatus(cPid) !== 'live' ? 'Deleted account' : c.name;
        targetIp = meta(c).ipHash;
      }
    }
    if ((me && targetPid === me) || (hasPlayer && msg.playerId === conn.id)) return err(conn, 'invalid', 'report'); // no self-reports
    if (targetPid && !targetIp && !amb) {
      const online = [...(byPid.get(targetPid) || [])][0];
      targetIp = online ? meta(online).ipHash : store.q.accByPid.get(targetPid)?.last_ip_hash || null;
    }
    if (targetPid && !targetName && !amb) targetName = profileNameOf(targetPid, store.q.accByPid.get(targetPid)?.name || null);
    const note = typeof msg.note === 'string' ? normalizeText(msg.note).slice(0, 300) : null;
    // the reporter's recent lines; PMs only when they are with the reported account (a report about campus
    // chat does not carry the reporter's private conversations with third parties)
    const seen = s.ring
      .filter((l) => l.t !== 'pm' || (targetPid && (l.from?.pid === targetPid || l.to?.pid === targetPid)))
      .map((l) => ({ id: l.id, ch: l.ch || 'pm', from: l.from?.pid, name: l.from?.name, to: l.to?.pid, text: l.text, ts: l.ts }))
      .filter((l) => !Number.isInteger(l.id) || !!store.q.msgGet.get(l.id)) // a deleted account's lines never re-enter a report
      .slice(-RING); // the newest RING lines as context, even when the ring holds a longer history
    const context = JSON.stringify({ seen, around, playerId: hasPlayer ? msg.playerId : null });
    const insert = () => store.q.reportInsertAmbient.run(now(), me, s.ipHash, targetPid, targetIp, targetName, hasMsg ? msg.msgId : null, msg.reason, note || null, context, amb ? 1 : 0);
    let r;
    if (!me) r = insert();
    else { const w = asAccount(conn, insert); if (!w) return; r = w.value; }
    log('report', { id: Number(r.lastInsertRowid), reason: msg.reason, ambient: amb });
    send(conn, { t: 'reported', id: Number(r.lastInsertRowid) });
  }

  async function onAuthStart(conn, msg) {
    const s = meta(conn);
    if (s.authBusy) return err(conn, 'rate', 'auth_start');
    if (typeof msg.email !== 'string' || msg.email.length > 254) return send(conn, { t: 'auth', state: 'error', error: 'invalid' });
    // no code is sent before the terms, the privacy notice and the age line are accepted (while chat or PMs are on)
    if ((feat.chat || feat.pm) && !termsOk(msg)) return send(conn, { t: 'auth', state: 'error', error: 'terms' });
    s.authBusy = true;
    try {
      const res = await auth.start(msg.email, s.ipHash);
      send(conn, { t: 'auth', ...res });
    } finally { s.authBusy = false; }
  }

  function onAuthCode(conn, msg) {
    const s = meta(conn);
    if (typeof msg.email !== 'string' || msg.email.length > 254 || typeof msg.code !== 'string' || msg.code.length > 16) return send(conn, { t: 'auth', state: 'error', error: 'invalid' });
    if (isIpBanned(s.ipHash)) { hub.kick(conn, 'banned'); return; }
    if ((feat.chat || feat.pm) && !termsOk(msg)) return send(conn, { t: 'auth', state: 'error', error: 'terms' });
    // a deletion the poll has not seen yet (the admin tool, up to 2 s ago) is acted on before a sign-in can revive its
    // mark: the old connections go back to guests and the hunt forgets the old record first, so the revived account
    // never meets them (review of #171, Neon). The sequence read before the sweep is recorded once it succeeds, so one
    // change costs one sweep however many code frames arrive before the poll (#267); a change committed during the
    // sweep (or a failed sweep) is still caught by the next frame or poll.
    if (hub.year && reconciledYearRef !== hub.year) reconcileYear('start');
    const seq = store.getSetting('mod_seq');
    if (seq !== modSeq) {
      dropDeleted();
      modSeq = seq;
      if (conn.closing || conn.closed || hub.conns.get(conn.id) !== conn) return; // the sweep's ban check closed this very connection: no sign-in on it
    }
    const res = auth.verify(
      msg.email,
      msg.code,
      s.ipHash,
      termsOk(msg) ? TERMS_VERSION : null,
      bodyGender(conn.look),
      (cand) => (hub.names?.free ? hub.names.free(cand, now()) : true),
    );
    if (res.state !== 'signed_in') return send(conn, { t: 'auth', ...res });
    if (s.account) detach(conn);
    s.token = res.token;
    attach(conn, res.row);
    if (res.event === 'new') emitEvent('account_new', { conn, pid: res.row.pid, unr: isUnrRow(res.row, policy) });
    log('signed_in', { id: conn.id, pid: res.account.pid });
    welcomeAccount(conn, res.token, { isNew: !!res.isNew });
  }

  async function onUnrVerifyStart(conn, msg) {
    const s = meta(conn);
    if (!s.account) return send(conn, { t: 'unr_verify', state: 'error', error: 'auth_required' });
    const cur = store.q.accByPid.get(s.account.pid);
    if (!cur || cur.deleted || !s.token || !store.q.liveSess.get(hasher.token(s.token), s.account.pid)) {
      dropDeleted();
      return send(conn, { t: 'unr_verify', state: 'error', error: 'auth_required' });
    }
    if (isUnrConn(conn)) return send(conn, { t: 'unr_verify', state: 'error', error: 'already_verified' });
    if (s.authBusy) return err(conn, 'rate', 'unr_verify_start');
    if (typeof msg.email !== 'string' || msg.email.length > 254) return send(conn, { t: 'unr_verify', state: 'error', error: 'invalid' });
    s.authBusy = true;
    try {
      const res = await auth.startUnrVerify(msg.email, s.ipHash, s.account.pid);
      send(conn, { t: 'unr_verify', ...res });
    } finally { s.authBusy = false; }
  }

  function onUnrVerifyCode(conn, msg) {
    const s = meta(conn);
    if (!s.account) return send(conn, { t: 'unr_verify', state: 'error', error: 'auth_required' });
    if (isUnrConn(conn)) return send(conn, { t: 'unr_verify', state: 'error', error: 'already_verified' });
    if (typeof msg.email !== 'string' || msg.email.length > 254 || typeof msg.code !== 'string' || msg.code.length > 16) {
      return send(conn, { t: 'unr_verify', state: 'error', error: 'invalid' });
    }
    if (isIpBanned(s.ipHash)) { hub.kick(conn, 'banned'); return; }
    const tokenHash = s.token ? hasher.token(s.token) : '';
    const res = auth.verifyUnrCode(msg.email, msg.code, s.ipHash, s.account.pid, tokenHash);
    if (res.state !== 'verified') {
      if (res.error === 'auth_required') dropDeleted();
      return send(conn, { t: 'unr_verify', ...res });
    }
    const pid = res.row.pid;
    for (const c of byPid.get(pid) || []) {
      const pub = publicAccount(res.row, policy);
      meta(c).account = pub;
      setStudent(c);
      setUnr(c);
      refreshSendPermission(c);
      hub.refreshPresence?.(c);
      const acct = { ...pub, name: displayNameOf(c, pub.name) };
      send(c, { t: 'auth', state: 'signed_in', account: acct });
    }
    emitEvent('unr_verified', { conn, pid });
    send(conn, { t: 'unr_verify', state: 'verified', welcomeGranted: !!res.welcomeGranted });
  }

  // the terms of use, the privacy notice and the age line, accepted in this version (docs/chat/TERMS-DRAFT.md)
  function termsOk(msg) { return msg.terms === TERMS_VERSION && msg.age === true; }
  // a signed-in account accepts the current terms (made before them, or the version changed)
  function onTermsAccept(conn, msg) {
    const s = meta(conn);
    if (!s.account) return err(conn, 'auth_required', 'terms_accept');
    if (!termsOk(msg)) return err(conn, 'invalid', 'terms_accept');
    const cur = store.q.accByPid.get(s.account.pid);
    if (!cur || cur.deleted) { dropDeleted(); return; } // deleted by the tool a moment ago: no terms on a mark
    // ... or right now; the row is read in the same transaction, so a deletion after it cannot hand back a mark or nothing
    const done = asAccount(conn, () => { store.q.accTerms.run(TERMS_VERSION, now(), s.account.pid); return store.q.accByPid.get(s.account.pid); });
    const row = done?.value;
    if (!row) return;
    for (const c of byPid.get(row.pid) || []) {
      const pub = publicAccount(row, policy);
      meta(c).account = pub;
      const acct = { ...pub, name: displayNameOf(c, pub.name) };
      send(c, { t: 'auth', state: 'signed_in', account: acct });
    }
    log('terms_accept', { pid: row.pid });
  }
  // "Delete my account": the player's own account, every tab of it signed out (store.deleteAccount says what goes)
  function onAccountDelete(conn, msg) {
    const s = meta(conn);
    if (!s.account) return err(conn, 'auth_required', 'account_delete');
    if (msg.confirm !== 'delete') return err(conn, 'invalid', 'account_delete');
    const pid = s.account.pid;
    // a hunt exclusion keeps the row as a mark, like a mute (docs/SAFETY.md §12); the hunt record goes in dropDeleted
    // Only while the account is live and this connection's own session exists, checked in the deletion's own write (as
    // every other account write, issue #176 point 4): after a deletion by the admin tool that kept a mark, a connection
    // not yet signed out by the poll changes nothing and leaves no second audit row.
    const res = store.deleteAccount(pid, 'self', { hold: huntHold, live: s.token ? hasher.token(s.token) : '' });
    // the same path as the admin tool's deletion: every connection is checked against its session now (the poll does it
    // again; modSeq is left to the poll, so other pending changes are never skipped)
    dropDeleted();
    if (res) log('account_delete', { pid, kept: !!res.kept });
  }

  function onLogout(conn) {
    const s = meta(conn);
    const token = s.token;
    const pid = s.account?.pid;
    if (token) auth.logout(token);
    // the revoked token signed in other tabs/sockets too (hello with the same token): sign all of them out
    const others = token && pid ? [...(byPid.get(pid) || [])].filter((c) => c !== conn && meta(c).token === token) : [];
    detach(conn);
    signedOut(conn);
    for (const c of others) { detach(c); signedOut(c); }
  }

  function onHistory(conn, msg) {
    const s = meta(conn);
    // campus history: ambient lines for everyone while the stream is on; real lines only for accounts while chat is on
    if (!s.account && !(msg.ch === 'campus' && feat.stream)) return err(conn, 'auth_required', 'history');
    const blocked = s.account ? blocksOf(s.account.pid) : (s.guestBlocks || new Set());
    let rows;
    if (msg.ch === 'campus') {
      if (s.account && feat.chat) rows = store.q.msgCampus.all(cfg.historyLen).filter((r) => feat.stream || !r.ambient);
      else if (feat.stream) rows = store.q.msgCampusAmbient.all(cfg.historyLen);
      else rows = [];
    } else if (msg.ch === 'pm' && s.account) {
      rows = store.q.msgPm.all(s.account.pid, s.account.pid, cfg.historyLen);
    } else return err(conn, 'invalid', 'history');
    const items = rows.reverse().filter((r) => !blocked.has(r.from_pid) && (r.ambient || !store.activeSanction('ban', r.from_pid))).map((r) => {
      const line = chatLine(r);
      if (r.ch === 'pm') {
        line.to.name = r.to_pid === s.account.pid
          ? displayNameOf(conn, s.account.name)
          : profileNameOf(r.to_pid, store.q.accByPid.get(r.to_pid)?.name || null);
      }
      return line;
    });
    send(conn, { t: 'history', ch: msg.ch, items });
    // the lines this connection was shown may be reported like live ones: into its ring (newest RING lines, by id),
    // so a guest's report of a campus history line is found (launch review, Neon L2)
    if (msg.ch === 'campus' && items.length) {
      const seen = new Map(s.ring.map((l) => [l.id, l]));
      for (const l of items) if (!seen.has(l.id)) seen.set(l.id, l);
      // as many as were delivered (launch re-review, Neon N2), so every history line on screen can be reported
      s.ring = [...seen.values()].sort((a, b) => a.ts - b.ts || a.id - b.id).slice(-Math.max(RING, cfg.historyLen));
      // every line of the latest history reply stays reportable however many live lines follow (bounded by historyLen)
      s.histIds = new Set(items.map((l) => Number(l.id)));
    }
  }

  function onPref(conn, msg, kind) {
    const s = meta(conn);
    if (!s.account) return err(conn, 'auth_required', kind);
    const cur = store.q.accByPid.get(s.account.pid);
    if (!cur || cur.deleted) { dropDeleted(); return; } // deleted by the tool a moment ago: no settings on a mark
    const pid = s.account.pid;
    if (kind === 'pm_pref') {
      if (msg.from !== 'everyone' && msg.from !== 'nobody') return err(conn, 'invalid', kind);
      if (!asAccount(conn, () => store.q.accPmPref.run(msg.from, pid))) return; // ... or right now: nothing on a mark
    } else {
      if (typeof msg.on !== 'boolean') return err(conn, 'invalid', kind);
      if (!asAccount(conn, () => store.q.accSelfMute.run(msg.on ? 1 : 0, pid))) return;
    }
    refreshAccount(s.account.pid);
  }

  /**
   * An ambient player's line (server/ambient/talk). Goes out exactly like a real line ({t:'chat', ch, id, from, text,
   * ts}), but to everyone: campus to every real player (guests included), near to every real player within
   * NEARBY_CHAT_RADIUS of the speaker. Self-muted accounts and anyone who blocked the speaker do not get it.
   * Stored with the ambient flag, logged with ambient:true. -> number of recipients
   */
  function ambientLine(bot, ch, text, info = {}) {
    if (!feat.stream || !bot || typeof text !== 'string' || (ch !== 'campus' && ch !== 'near')) return 0;
    const r2 = NEARBY_CHAT_RADIUS * NEARBY_CHAT_RADIUS;
    const targets = [];
    for (const c of hub.conns.values()) {
      if (!realConn(c) || c.closing || c.closed) continue;
      if (ch === 'near') {
        if (!bot.pos || !c.pos || c.ready === false) continue;
        if ((c.pos.x - bot.pos.x) ** 2 + (c.pos.z - bot.pos.z) ** 2 > r2) continue;
      }
      const s = meta(c);
      if (s.account) { if (s.account.selfMuted || blocksOf(s.account.pid).has(bot.pid)) continue; }
      else if (s.guestBlocks?.has(bot.pid)) continue;
      targets.push(c);
    }
    if (ch === 'near' && !targets.length) return 0;
    const ts = now();
    let id;
    try { id = Number(store.q.msgInsertAmbient.run(ts, ch, bot.pid, bot.name, text).lastInsertRowid); }
    catch (e) { log('chat_error', { where: 'ambient_store', error: String(e && e.message).slice(0, 120) }); return 0; }
    const out = { t: 'chat', ch, id, from: { id: bot.id, pid: bot.pid, name: bot.name }, text, ts };
    for (const c of targets) { send(c, out); pushRing(c, out); }
    log('chat', { ambient: true, ch, id, tpl: info.tpl, n: targets.length });
    return targets.length;
  }

  // ---- contract ----
  return {
    handles: ['chat', 'pm', 'block', 'unblock', 'mute_self', 'report', 'auth_start', 'auth_code', 'auth_logout', 'terms_accept', 'account_delete', 'unr_verify_start', 'unr_verify_code', 'pm_pref', 'history'],

    onHello(conn, msg) {
      if (hub.year && reconciledYearRef !== hub.year) reconcileYear('start');
      if (msg && typeof msg.tabId === 'string' && msg.tabId.length > 0 && msg.tabId.length <= 64 && !conn.tabId) {
        conn.tabId = msg.tabId;
      }
      const s = meta(conn);
      if (isIpBanned(s.ipHash)) { log('refuse_banned_ip', { id: conn.id }); return { code: 'banned' }; }
      if (msg && typeof msg.auth === 'string' && msg.auth.length <= 128) {
        const row = auth.resolve(msg.auth);
        if (row && store.activeSanction('ban', row.pid)) { log('refuse_banned_account', { id: conn.id }); return { code: 'banned' }; }
        // chat and PMs both off (launch): no account is attached, the visitor plays as a guest. The token is kept
        // (not revoked, nothing sent) and attached when chat or PMs come back on (attachHeld; launch review, Neon L3)
        if (row && !accountsOn()) { s.heldToken = msg.auth; return undefined; }
        if (row) {
          s.token = msg.auth;
          attach(conn, row);
        }
        const signedIn = !!row;
        // sent after core's welcome (core sends welcome synchronously after onHello returns)
        setImmediate(() => {
          // core refused or closed the socket after onHello (no onLeave for those): forget it
          if (hub.conns.get(conn.id) !== conn) { detach(conn); return; }
          if (!accountsOn()) return;
          if (signedIn) welcomeAccount(conn, null); else send(conn, { t: 'auth', state: 'signed_out' });
        });
      }
      return undefined;
    },

    onMessage(conn, msg) {
      try {
        const t = msg && msg.t;
        const s = meta(conn);
        const allowed = t === 'history' ? (msg.ch === 'pm' ? feat.pm : feat.chat || feat.stream)
          : t === 'chat' ? feat.chat
          : t === 'mute_self' ? feat.chat || feat.stream
          : PM_TYPES.includes(t) ? feat.pm
          : t === 'auth_logout' ? accountsOn() || !!s.account // a signed-in connection can always sign out
          : AUTH_TYPES.includes(t) ? accountsOn()
          : MOD_TYPES.includes(t) ? feat.chat || feat.pm || feat.stream : false;
        if (!allowed) return err(conn, 'disabled', typeof t === 'string' ? t.slice(0, 16) : undefined);
        if (isIpBanned(s.ipHash) || (s.account && store.activeSanction('ban', s.account.pid))) { hub.kick(conn, 'banned'); return; }
        // a signed-in connection's sign-out is never refused for speed: the page already shows a guest and does not ask
        // twice, so a refusal would leave the account attached to it (review of #171, Opus). Once it is a guest, a
        // further auth_logout is rate-limited like anything else.
        if (!(t === 'auth_logout' && s.account) && !take(s.bucket, CONN_BURST, CONN_PER_S)) return err(conn, 'rate', t);
        switch (t) {
          case 'chat': return onChat(conn, msg);
          case 'pm': return onPm(conn, msg);
          case 'block': return onBlock(conn, msg, true);
          case 'unblock': return onBlock(conn, msg, false);
          case 'report': return onReport(conn, msg);
          case 'auth_start': onAuthStart(conn, msg).catch((e) => { log('auth_error', { error: String(e && e.message).slice(0, 120) }); err(conn, 'server', t); }); return;
          case 'auth_code': return onAuthCode(conn, msg);
          case 'unr_verify_start': onUnrVerifyStart(conn, msg).catch((e) => { log('auth_error', { error: String(e && e.message).slice(0, 120) }); err(conn, 'server', t); }); return;
          case 'unr_verify_code': return onUnrVerifyCode(conn, msg);
          case 'auth_logout': return onLogout(conn);
          case 'terms_accept': return onTermsAccept(conn, msg);
          case 'account_delete': return onAccountDelete(conn, msg);
          case 'history': return onHistory(conn, msg);
          case 'pm_pref': return onPref(conn, msg, 'pm_pref');
          case 'mute_self': return onPref(conn, msg, 'mute_self');
          default: return err(conn, 'invalid', t);
        }
      } catch (e) {
        log('chat_error', { t: msg && msg.t, error: String(e && e.message).slice(0, 160) });
        err(conn, 'server', msg && msg.t);
      }
    },

    onLeave(conn) {
      const s = conn.meta?.s2;
      if (!s) return;
      if (s.guestPid && guestPids.get(s.guestPid) === conn) guestPids.delete(s.guestPid);
      detach(conn);
    },

    features, whisperTargetFor, verifiedFor, isUnrConn,
    ambientLine,
    reconcileYear,
    onEvent(fn) { eventHooks.push(fn); return () => { const i = eventHooks.indexOf(fn); if (i >= 0) eventHooks.splice(i, 1); }; },
    /** server/ambient calls this once it runs: the stream switch can turn on, features go out again */
    attachAmbient(a) {
      ambient = a || null;
      applyFeatures(readFeatures());
      try { hub.setFeatures(features()); } catch (e) { log('chat_error', { where: 'attachAmbient', error: String(e && e.message).slice(0, 120) }); }
      log('ambient_attached', { stream: feat.stream });
    },

    close() {
      clearInterval(pollTimer); clearInterval(purgeTimer);
      try { offJoin?.(); } catch { /* hub gone */ }
      if (ownStore) store.close();
    },

    // for tests and the server's /health
    _internals: { store, hasher, auth, poll, purge, reconcileProfiles, reconcileYear, cfg, byPid, chatBuckets, recent, floods, codePointLength },
  };
}
