// The presence hub: connections, hello/welcome, validation, rate limits, interest-managed snapshots.
// Contract: docs/PROTOCOL.md ("Transport", message tables, "Server module interface").
import { performance } from 'node:perf_hooks';
import { createHash, randomBytes, randomInt } from 'node:crypto';

// logs never carry raw IP addresses: a short per-process keyed hash still lets one connection be followed in a log
const LOG_SALT = randomBytes(16);
export function logIp(ip) { return ip ? createHash('sha256').update(LOG_SALT).update(String(ip)).digest('hex').slice(0, 12) : null; }
import {
  PROTOCOL_VERSION, TICK_HZ, FAR_EVERY, NEAR_RADIUS, EMOTES, PHRASES, encodeSnapshot, validLook, normalizePlayerLook, validState,
  MAX_LEVEL, LEVEL_UP_MIN_MS, NO_BANNER, BROOM_TYPE,
} from '../../shared/protocol.js';
import { Bucket, makeBuckets } from './ratelimit.js';
import { canonIp, isLoopback, capKey, isV6Key } from './ip.js';
import { Names, newToken, validName, isLegacyGuestName, validateCustomName, isValidDisplayName } from './names.js';
import { NAME_RAW_MAX } from '../../shared/names.js';
import { bodyGender } from '../../shared/bodies.js';
import { isUnrAcc } from '../../shared/econ-unr.js';
import { ERRAND_TYPES_FALLBACK } from '../../shared/prof-errands.js';
import { QF_TYPES_FALLBACK } from '../../shared/quadfun.js';
import { createMover, applyState, requestTeleport, H_BUDGET_MAX, V_BUDGET_MAX } from './movement.js';
import { SpatialGrid, selectInterest } from './interest.js';
import { isPlayFirstOn } from './config.js';

const credit = (v, max) => Math.min(max, Math.max(0, v)); // a distance credit handed over by the hunt

// Message types S2 may handle (docs/PROTOCOL.md); used for the 'disabled' answer when server/chat is absent.
export const CHAT_TYPES = ['chat', 'pm', 'block', 'unblock', 'mute_self', 'report', 'auth_start', 'auth_code', 'auth_logout', 'pm_pref', 'history', 'terms_accept', 'account_delete', 'unr_verify_start', 'unr_verify_code'];
const CORE_TYPES = new Set(['hello', 's', 'tp', 'look', 'name', 'em', 'ph', 'lv']);
const HUNT_TYPES_FALLBACK = new Set(['pick', 'bag', 'standing', 'give']); // answered 'disabled' when server/hunt is not loaded
// PROF_ERRANDS: answered 'disabled' (no violation score) when server/errands is not attached (its own wrapper takes them)
const ERRAND_TYPES = new Set(ERRAND_TYPES_FALLBACK);
// QUAD_FUN: server/quadfun takes its qf_* frames off the socket before the hub sees them; one that reaches the hub means
// the module is not attached (QUAD_FUN off): answered 'disabled', never scored as a violation.
const QF_FALLBACK = new Set(QF_TYPES_FALLBACK);

// WebSocket close codes the server uses (an {t:'err', code} frame precedes the close when there is a reason).
export const CLOSE = {
  shutdown: 1001,   // server restart / SIGTERM: reconnect later
  violation: 1008,  // repeated invalid frames, flood, origin, missing hello
  tooBig: 1009,     // frame above MAX_FRAME_BYTES (closed by ws itself)
  full: 1013,       // MAX_CONNECTIONS / MAX_PER_IP reached: try again later
  idle: 4000,       // nothing received for 120 s
  replaced: 4001,   // the same resume token connected again (new tab / network switch)
  kicked: 4002,     // hub.kick (S2 moderation) or a refusal from S2 onHello
  version: 4003,    // protocol version mismatch: do not retry with the same client
};

export const DEFAULT_TIMING = {
  helloTimeoutMs: 10_000,
  idleMs: 120_000,
  pingMs: 15_000,
  sweepMs: 1_000,
  countEveryMs: 2_000,
  youMinMs: 200,          // at most 5 corrections per second
  violationLimit: 10,     // score at which the connection is closed
  violationDecayMs: 10_000, // one point of score forgiven per 10 s
  snapSkipBytes: 256 * 1024,  // skip snapshots for a client whose send buffer is above this
  killBytes: 2 * 1024 * 1024, // terminate a client whose send buffer is above this
  closeGraceMs: 1_000,        // a closed socket whose peer ignores the close handshake is terminated after this
  funnelTimeoutMs: 60_000,    // a pre-hello funnel load probe socket (FUNNEL_STATS=1 only) is closed after this
};

// Pre-hello frames of the first-session funnel's load probe socket (server/stats/funnel.js). Routed only while the
// funnel is attached (hub.funnel); otherwise such a first frame is a missing hello like any other.
const FUNNEL_PRE_TYPES = new Set(['funnel_open', 'funnel_fail']);
const FUNNEL_PRE_MAX_FRAMES = 4;

const WS_OPEN = 1;
export const ID_QUARANTINE_MS = 10 * 60_000;

const normIp = canonIp;
export { isLoopback };

export function createHub(cfg, opts = {}) {
  const timing = { ...DEFAULT_TIMING, ...(opts.timing || {}) };
  const now = opts.now || Date.now;
  const quiet = !!cfg.quiet;
  const names = opts.names || new Names();
  const grid = new SpatialGrid();

  const conns = new Map();     // id -> conn (welcomed players only)
  // Ambient players (server/ambient/sim): entries of the same shape as a welcomed conn's public side
  // ({id, name, look, level, pos, entry, ready}) without a socket. Same id space and name pool as players, in
  // snapshots, join/leave, count and em/ph exactly like a player; never in `conns` (nothing is ever sent to them).
  const bots = new Map();      // id -> bot entry
  const tickHooks = [];        // fn(tMs) before every snapshot tick (the ambient simulation)
  const exprHooks = [];        // fn(conn, msg) after a real player's accepted em/ph
  const joinHooks = [];        // fn(conn) after a real player's welcome
  const leaveHooks = [];       // fn(conn) synchronously when a live real player retires
  const renameHooks = [];      // fn(conn, requestedName) after an account rename
  const stateHooks = [];       // fn(conn, r, first, t) after a real player's accepted state (r: applyState's result)
  const sockets = new Set();   // every counted socket's conn, including before hello (closing ones are not counted)
  const perIp = new Map();     // capKey(ip) (IPv4, or the IPv6 /64) -> counted socket count
  const capOf = (key) => (isV6Key(key) ? (cfg.maxPerV6Prefix ?? 250) : cfg.maxPerIp);
  const tokenOwner = new Map();// resume token -> online conn
  const routes = new Map();    // 'GET /path' -> handler
  const freedIds = new Map();  // id -> ms it was freed (insertion order = time order); not drawn again for ID_QUARANTINE_MS
  let tick = 0;
  let lastCountKey = '', lastCountAt = 0;
  let chat = null;
  let chatTypes = new Set(CHAT_TYPES);
  let hunt = null;               // server/hunt (createHunt): finds, bags, the season (docs/HUNT.md)
  let huntTypes = new Set();
  let fly = null;                // server/fly (createFly): broom flight state relay (lane T7)
  let profiles = null;           // server/core/profiles.js: signed-in account character profiles (ONBOARD_ENABLED=1)
  let closing = false;
  const startedAt = now();

  const stats = {
    msgsIn: 0, msgsOut: 0, bytesIn: 0, bytesOut: 0, snapshots: 0, snapBytes: 0, snapEntries: 0,
    corrections: 0, violations: 0, rateDrops: 0, closes: {}, tickMs: [],
  };

  const hub = {
    conns, bots, routes, features: { chat: false, pm: false, stream: false, auth: false, ...(playFirstOn(cfg) ? { playFirst: true } : {}) }, stats, names, grid,
    ambient: null, // server/ambient/index.js createAmbient() result {sim, features(), close()} (hub.attachAmbient)
    sim: null,     // the ambient simulation (createAmbientSim sets it)
    get tick() { return tick; },
    get sockets() { return sockets; },
    get onboardEnabled() { return !!cfg.onboardEnabled; },

    log(event, data = {}) {
      if (quiet && !/error|warn|refus|kick|violation/i.test(event)) return;
      const line = JSON.stringify({ ts: new Date().toISOString(), ev: event, ...data });
      if (/error/i.test(event)) console.error(line); else console.log(line);
    },

    send(conn, obj) {
      const ws = conn.ws;
      if (!ws || ws.readyState !== WS_OPEN) return false;
      const s = JSON.stringify(obj);
      ws.send(s);
      stats.msgsOut++; stats.bytesOut += s.length;
      if (ws.bufferedAmount > timing.killBytes) dropSlow(conn);
      return true;
    },

    broadcast(obj, filter) {
      const s = JSON.stringify(obj);
      for (const c of conns.values()) {
        if (filter && !filter(c)) continue;
        if (c.ws.readyState !== WS_OPEN) continue;
        c.ws.send(s); stats.msgsOut++; stats.bytesOut += s.length;
      }
    },

    // other welcomed players within radius (metres, horizontal) of conn's accepted position
    nearby(conn, radius) {
      const out = [];
      if (!conn.ready) return out;
      const r2 = radius * radius, p = conn.pos;
      for (const c of conns.values()) {
        if (c === conn || !c.ready) continue;
        const dx = c.pos.x - p.x, dz = c.pos.z - p.z;
        if (dx * dx + dz * dz <= r2) out.push(c);
      }
      return out;
    },

    // S2: a player signed in mid-session. With ONBOARD_ENABLED=1 and profiles attached, a stored account
    // character (name + look) is restored, or a guest's chosen custom character is saved as the account's first
    // character. Otherwise (and always for invalid names) behaves as the legacy list-name rename.
    rename(conn, name) {
      if (!conn || conn.phase !== 'live' || gone(conn)) return false;
      conn.visitor = false;
      if (cfg.onboardEnabled && conn.account?.pid && profiles) {
        const pid = conn.account.pid;
        const pidOwner = `pid:${pid}`;
        // Switch hunt holder to the signed-in account BEFORE clamping the restored look so earned unlocks stay intact.
        if (hunt?.onAccount) {
          try { hunt.onAccount(conn); } catch (e) { hub.log('hunt_error', { where: 'onAccount', err: e.stack }); }
        }
        let saved = null;
        try { saved = profiles.get(pid); } catch (e) { hub.log('profiles_error', { where: 'rename_get', err: e.stack }); }
        if (saved && isValidDisplayName(saved.name)) {
          const prevOwner = conn.nameOwner;
          const prevName = conn.name;
          const tNow = now();
          // Release current claim first so a guest named "Alex" signing into saved "Alex" does not collide with itself.
          names.release(prevName, prevOwner);
          const u = names.resolveUnique(saved.name, tNow, pidOwner);
          if (u) {
            names.claim(u.name, pidOwner, tNow);
            conn.name = u.name;
            conn.baseName = saved.name;
            conn.customName = !isLegacyGuestName(saved.name);
            conn.nameOwner = pidOwner;
          } else {
            const uFallback = resolveAccountName(name, tNow, pidOwner, bodyGender(conn.look));
            const fallback = uFallback?.name || names.generate(tNow, bodyGender(conn.look)) || prevName;
            names.claim(fallback, pidOwner, tNow);
            conn.name = fallback;
            conn.baseName = null;
            conn.customName = false;
            conn.nameOwner = pidOwner;
          }
          const clamped = applyClampedLook(conn, saved.look);
          if (clamped) conn.look = clamped;
          refreshJoin(conn);
          hub.send(conn, { t: 'profile', pid, name: conn.name, look: conn.look, saved: true });
          hub.log('profile_restore', { id: conn.id, name: conn.name });
          fireRename(conn, saved.name);
          return true;
        }
        // Only adopt a guest's custom character into a fresh account — never copy another account's (`pid:*`) profile!
        const wasGuestOwned = typeof conn.nameOwner === 'string' && conn.nameOwner.startsWith('conn:');
        if (wasGuestOwned && conn.customName && isValidDisplayName(conn.baseName || conn.name)) {
          const base = conn.baseName || conn.name;
          const prevOwner = conn.nameOwner;
          const prevName = conn.name;
          const tNow = now();
          names.release(prevName, prevOwner);
          const u = names.resolveUnique(base, tNow, pidOwner);
          if (u) {
            names.claim(u.name, pidOwner, tNow);
            conn.name = u.name;
            conn.baseName = base;
            conn.nameOwner = pidOwner;
          } else {
            const uFallback = resolveAccountName(name, tNow, pidOwner, bodyGender(conn.look));
            const fallback = uFallback?.name || names.generate(tNow, bodyGender(conn.look)) || prevName;
            names.claim(fallback, pidOwner, tNow);
            conn.name = fallback;
            conn.baseName = null;
            conn.customName = false;
            conn.nameOwner = pidOwner;
          }
          const clamped = applyClampedLook(conn, conn.look);
          if (clamped) conn.look = clamped;
          try { profiles.save(pid, { name: conn.baseName || conn.name, look: conn.look }); } catch (e) { hub.log('profiles_error', { where: 'rename_save', err: e.stack }); }
          refreshJoin(conn);
          hub.send(conn, { t: 'profile', pid, name: conn.name, look: conn.look, saved: true });
          hub.log('profile_save', { id: conn.id, name: conn.name });
          fireRename(conn, conn.baseName || conn.name);
          return true;
        }
        // Account switch (e.g. Account A -> fresh Account B on same socket): drop A's custom-name flags before falling through.
        if (!wasGuestOwned) {
          conn.customName = false;
          conn.baseName = null;
        }
      }
      if (!validName(name)) { hub.log('warn_rename_refused', { id: conn.id }); return false; }
      const tNow = now();
      const nextOwner = ownerOf(conn);
      const prevName = conn.name;
      const prevOwner = conn.nameOwner;
      names.release(prevName, prevOwner);
      const u = resolveAccountName(name, tNow, nextOwner, bodyGender(conn.look));
      const finalName = u?.name || prevName;
      names.claim(finalName, nextOwner, tNow);
      conn.name = finalName;
      conn.nameOwner = nextOwner;
      if (finalName !== prevName) refreshJoin(conn);
      hub.log('rename', { id: conn.id, name: finalName });
      fireRename(conn, name);
      return true;
    },

    // Hook for chat sign-out (server/chat/index.js detach): clears account-owned custom name/flags and UNR outfit on this socket.
    onSignOut(conn) {
      if (!conn || conn.phase !== 'live' || gone(conn)) return false;
      const hadUnrOutfit = conn.look?.outfit === 'unr'
        || (Array.isArray(conn.look?.acc) && conn.look.acc.some((id) => isUnrAcc(id)));
      if (hadUnrOutfit) {
        const clamped = applyClampedLook(conn, conn.look);
        if (clamped) conn.look = clamped;
      }
      if (!cfg.onboardEnabled) {
        if (hadUnrOutfit) refreshJoin(conn);
        return hadUnrOutfit;
      }
      const guestOwner = `conn:${conn.ownerNonce}`;
      const prevName = conn.name;
      const prevOwner = conn.nameOwner;
      conn.customName = false;
      conn.baseName = null;
      conn.visitor = false;
      if (typeof prevOwner === 'string' && prevOwner.startsWith('pid:')) {
        const tNow = now();
        const fresh = names.generate(tNow, bodyGender(conn.look));
        names.release(prevName, prevOwner);
        const nextName = fresh || prevName;
        names.claim(nextName, guestOwner, tNow);
        conn.name = nextName;
        conn.nameOwner = guestOwner;
        refreshJoin(conn);
        hub.send(conn, { t: 'profile', cleared: true, name: conn.name });
      } else if (hadUnrOutfit) {
        refreshJoin(conn);
      }
      return true;
    },

    kick(conn, code = 'kicked') {
      if (conn && bots.get(conn.id) === conn) { hub.removeAmbient(conn, code); return; }
      closeConn(conn, CLOSE.kicked, code, code);
    },

    // Single-session enforcement (newest-wins): retire an older live socket of the same account.
    // Different tab/device: send `{t:'session_replaced'}` and close with CLOSE.replaced (4001) so it stops completely.
    // Same-tab reconnect: quietly retire the stale half-open socket (1000/'reconnect') without triggering session_replaced.
    replaceSession(conn, { sameTab = false } = {}) {
      if (!conn || gone(conn)) return false;
      conn.replaced = true;
      conn.sameTabReconnect = !!sameTab;
      if (sameTab) {
        closeConn(conn, 1000, null, 'reconnect');
      } else {
        if (conn.ws && conn.ws.readyState === WS_OPEN) {
          const frame = JSON.stringify({ t: 'session_replaced' });
          conn.ws.send(frame);
          stats.msgsOut++; stats.bytesOut += frame.length;
        }
        closeConn(conn, CLOSE.replaced, null, 'session_replaced');
      }
      return true;
    },

    // ---------- ambient players (server/ambient/sim) ----------
    // a real conn or an ambient entry by id
    entity(id) { return conns.get(id) || bots.get(id) || null; },
    // players online as every client sees it (welcome.count, count.n, /health players)
    online() { return conns.size + bots.size; },
    isAmbient(x) { const id = typeof x === 'object' && x ? x.id : x; return bots.has(id); },
    onTick(fn) { tickHooks.push(fn); return () => { const i = tickHooks.indexOf(fn); if (i >= 0) tickHooks.splice(i, 1); }; },
    onJoin(fn) { joinHooks.push(fn); return () => { const i = joinHooks.indexOf(fn); if (i >= 0) joinHooks.splice(i, 1); }; },
    onLeave(fn) { leaveHooks.push(fn); return () => { const i = leaveHooks.indexOf(fn); if (i >= 0) leaveHooks.splice(i, 1); }; },
    onRename(fn) { renameHooks.push(fn); return () => { const i = renameHooks.indexOf(fn); if (i >= 0) renameHooks.splice(i, 1); }; },
    onState(fn) { stateHooks.push(fn); return () => { const i = stateHooks.indexOf(fn); if (i >= 0) stateHooks.splice(i, 1); }; },
    funnel: null, // server/stats/funnel.js while STATS_ENABLED=1 and FUNNEL_STATS=1 (pre-hello load probes, GET /health funnel)
    onExpression(fn) { exprHooks.push(fn); return () => { const i = exprHooks.indexOf(fn); if (i >= 0) exprHooks.splice(i, 1); }; },
    // A bot comes online: id from the shared allocator, a list name unique among everyone online and among the
    // names held for reconnects. Returns the entry (the caller moves it by writing entry/pos) or null when full.
    addAmbient({ look, level = 1, x = 0, y = 0, z = 0, heading = 0, state = 0x04 } = {}) {
      if (closing) return null;
      const lk = validLook(look);
      if (!lk) throw new Error('addAmbient: invalid look');
      const t = now();
      const name = names.generate(t, bodyGender(lk));
      const id = allocId();
      if (!name || !id) { if (id) freeId(id); return null; }
      const nameOwner = `bot:${id}`;
      names.claim(name, nameOwner, t);
      const bot = {
        id, name, nameOwner, look: lk, level: Math.max(1, Math.min(MAX_LEVEL, level | 0)), lastLvAt: -Infinity,
        pos: { x, y, z }, entry: { id, x, y, z, heading, speed: 0, state }, ready: true,
        account: null, meta: {}, phase: 'live', buckets: makeBuckets(t), joinedAt: t,
      };
      bots.set(id, bot);
      hub.log('ambient_join', { id, name });
      return bot;
    },
    // A bot goes offline: `leave` to everyone who knew it; its name is held like a departed player's.
    removeAmbient(bot, reason = 'leave') {
      if (!bot || bots.get(bot.id) !== bot) return false;
      bots.delete(bot.id);
      freeId(bot.id);
      bot.phase = 'gone'; bot.ready = false;
      try { fly?.onLeave?.(bot); } catch (e) { hub.log('fly_error', { where: 'removeAmbient', err: e.stack }); }
      names.hold(bot.name, newToken(), now(), bot.nameOwner);
      const leave = JSON.stringify({ t: 'leave', id: bot.id });
      for (const c of conns.values()) {
        if (!c.known.delete(bot.id)) continue;
        if (c.ws.readyState === WS_OPEN) { c.ws.send(leave); stats.msgsOut++; stats.bytesOut += leave.length; }
      }
      try { bot.onRemoved?.(reason); } catch (e) { hub.log('ambient_error', { where: 'onRemoved', err: e.stack }); }
      hub.log('ambient_leave', { id: bot.id, name: bot.name, reason });
      return true;
    },
    // em/ph/lv/look for a bot: the same checks, limits and recipients as a player's message
    ambientEmote(bot, e) {
      if (bots.get(bot?.id) !== bot || !EMOTES.includes(e) || !bot.buckets.em.take(now())) return false;
      sendNear(bot, { t: 'em', id: bot.id, e });
      return true;
    },
    ambientPhrase(bot, i) {
      if (bots.get(bot?.id) !== bot || !Number.isInteger(i) || i < 0 || i >= PHRASES.length || !bot.buckets.ph.take(now())) return false;
      sendNear(bot, { t: 'ph', id: bot.id, i });
      return true;
    },
    ambientLevel(bot, level) {
      const t = now();
      if (bots.get(bot?.id) !== bot || level !== bot.level + 1 || level > MAX_LEVEL || t - bot.lastLvAt < LEVEL_UP_MIN_MS) return false;
      bot.level = level; bot.lastLvAt = t;
      hub.broadcast({ t: 'lv', id: bot.id, level }, (c) => c.known.has(bot.id));
      return true;
    },
    ambientLook(bot, look) {
      const lk = validLook(look);
      if (bots.get(bot?.id) !== bot || !lk || !bot.buckets.look.take(now())) return false;
      bot.look = lk;
      hub.broadcast({ t: 'join', id: bot.id, name: bot.name, look: lk, level: bot.level }, (c) => c.known.has(bot.id));
      return true;
    },

    setFeatures(f) {
      hub.features = pickFeatures(f, hub.features);
      hub.broadcast({ t: 'features', ...hub.features });
      hub.log('features', hub.features);
    },

    route(method, path, handler) { routes.set(`${String(method).toUpperCase()} ${path}`, handler); },

    attachChat(c) {
      chat = c;
      if (Array.isArray(c?.handles)) chatTypes = new Set(c.handles.filter((t) => typeof t === 'string' && !CORE_TYPES.has(t)));
      try { const f = c.features?.(); hub.features = pickFeatures(f, hub.features); } catch (e) { hub.log('chat_error', { where: 'features', err: e.stack }); }
    },
    refreshWhisperTarget(conn) { refreshJoin(conn, true); },
    refreshPresence(conn) { refreshJoin(conn); }, // S2: the verified badge came or went
    refreshWhisperView(viewer, candidates) {
      if (!viewer.showWhisperTargets || conns.get(viewer.id) !== viewer) return;
      for (const other of candidates) {
        if (viewer.known.has(other.id) && conns.get(other.id) === other) sendJoin(viewer, other, true);
      }
    },
    get chat() { return chat; },

    // server/hunt: {handles, onHello, onState, clampLook, onAccount, onMessage, onLeave, close}
    attachHunt(h) {
      hunt = h || null;
      huntTypes = new Set((h?.handles || []).filter((t) => typeof t === 'string' && !CORE_TYPES.has(t) && !chatTypes.has(t)));
    },
    get hunt() { return hunt; },
    // server/fly: {handles, onMessage, onLeave, close}
    attachFly(f) { fly = f || null; },
    get fly() { return fly; },
    // server/core/profiles.js: {get, save, updateLook, updateName, forget, close}
    attachProfiles(p) { profiles = p || null; },
    get profiles() { return profiles; },
    // the hub's clock (the movers' time), for modules that act outside a message (hunt: a sign-in on a live tab)
    now: () => now(),
    // the hunt moves a live connection back to where its holder is (a sign-in hop inside the holder's teleport
    // cooldown, server/hunt/index.js onAccount): the accepted position and the mover's credit, and a `you` correction
    relocate(conn, p, { hb = 0, vb = 0 } = {}) {
      if (gone(conn) || !conn.mv?.pos || !p || ![p.x, p.y, p.z].every(Number.isFinite)) return false;
      const t = now();
      conn.mv.pos = { x: p.x, y: p.y, z: p.z }; conn.mv.at = t; conn.mv.tp = null;
      conn.mv.hb = credit(hb, H_BUDGET_MAX); conn.mv.vb = credit(vb, V_BUDGET_MAX);
      conn.pos.x = p.x; conn.pos.y = p.y; conn.pos.z = p.z;
      if (conn.entry) { conn.entry.x = p.x; conn.entry.y = p.y; conn.entry.z = p.z; }
      stats.corrections++;
      conn.lastYouAt = t;
      hub.send(conn, { t: 'you', p: [round1(p.x), round1(p.y), round1(p.z)] });
      return true;
    },
    // a look decided by the server (hunt: a look field the holder no longer has unlocked); same recipients as `look`
    setLook(conn, look) {
      const lk = validLook(look);
      if (!lk || gone(conn) || conn.phase !== 'live') return false;
      if (!chat?.isUnrConn?.(conn)) {
        if (lk.outfit === 'unr') delete lk.outfit;
        if (Array.isArray(lk.acc)) {
          const keep = lk.acc.filter((id) => !isUnrAcc(id));
          if (keep.length) lk.acc = keep; else delete lk.acc;
        }
      }
      conn.look = lk;
      refreshJoin(conn);
      return true;
    },

    // server/ambient/index.js (A2): {sim, features(), close()} or null (AMBIENT=0). Closed before the chat module.
    attachAmbient(a) {
      if (!a) return;
      hub.ambient = a;
      if (a.sim && !hub.sim) hub.sim = a.sim;
    },

    // Before the HTTP upgrade (server.js): null when a socket from ip/origin may open, else the refusal
    // {status, code}. Refused upgrades never become WebSockets, so they never run a message handler or count.
    admit(ip, origin) {
      ip = normIp(ip);
      let r = null;
      if (closing) r = { status: 503, code: 'shutdown' };
      else if (!originAllowed(origin, ip)) r = { status: 403, code: 'origin' };
      else if (sockets.size >= cfg.maxConnections) r = { status: 503, code: 'full' };
      else if ((perIp.get(capKey(ip)) || 0) >= capOf(capKey(ip))) r = { status: 503, code: 'full_ip' };
      if (r) {
        const k = `refused_${r.code}`;
        stats.closes[k] = (stats.closes[k] || 0) + 1;
        if (r.code !== 'shutdown') hub.log('refused_upgrade', { ip: logIp(ip), code: r.code });
      }
      return r;
    },

    // a new WebSocket after the HTTP upgrade (server.js). The checks repeat admit() for direct callers (tests).
    accept(ws, { ip, origin }) {
      ip = normIp(ip);
      const conn = {
        id: 0, ownerNonce: randomBytes(8).toString('hex'), name: null, ip, origin: origin || null, look: null, level: 1, lastLvAt: -Infinity, pos: { x: 0, y: 0, z: 0 }, account: null, meta: {},
        ws, phase: 'hello', openedAt: now(), lastMsgAt: now(), ready: false,
        mv: createMover(), buckets: makeBuckets(now()), errBucket: new Bucket(5, 10, now()),
        vscore: 0, vAt: now(), known: new Set(), entry: null, resume: null,
        awaitPong: false, missedPongs: 0, lastYouAt: 0, bytesIn: 0, bytesOut: 0,
        closing: false, // closeConn/terminate was called: no more messages are handled, no longer counted
        closed: false,  // the socket's close event fired
        counted: true,
      };
      sockets.add(conn);
      conn.capKey = capKey(ip);
      perIp.set(conn.capKey, (perIp.get(conn.capKey) || 0) + 1);
      conn.onMsg = (data, isBinary) => onMessage(conn, data, isBinary);
      ws.on('message', conn.onMsg);
      ws.on('pong', () => { conn.awaitPong = false; conn.missedPongs = 0; });
      ws.on('close', (code) => onClose(conn, code));
      ws.on('error', (e) => hub.log('ws_error', { id: conn.id, err: e.message }));

      if (closing) return closeConn(conn, CLOSE.shutdown, 'restart', 'shutdown');
      if (!originAllowed(origin, ip)) return closeConn(conn, CLOSE.violation, 'origin', 'origin');
      if (sockets.size > cfg.maxConnections) return closeConn(conn, CLOSE.full, 'full', 'full');
      if (perIp.get(conn.capKey) > capOf(conn.capKey)) return closeConn(conn, CLOSE.full, 'full', 'full_ip');
      return conn;
    },

    tickOnce, sweep,
    health() {
      const h = { ok: true, players: hub.online(), uptimeS: Math.round((now() - startedAt) / 1000), version: cfg.version || '0', protocol: PROTOCOL_VERSION, chat: hub.features.chat, pm: hub.features.pm, stream: hub.features.stream };
      if (hub.funnel?.advertised === true) h.funnel = true; // STATS_ENABLED=1 and FUNNEL_STATS=1 only
      // PLAY_FIRST=1 with STUDENT_GATE=1 only (off: /health is unchanged); openSignup is the Welcome's sign-up label before the socket
      if (hub.features.playFirst) { h.playFirst = true; if (hub.features.openSignup) h.openSignup = true; }
      return h;
    },
    statsSnapshot(reset = false) {
      const t = stats.tickMs.slice().sort((a, b) => a - b);
      const q = (p) => (t.length ? t[Math.min(t.length - 1, Math.floor(p * t.length))] : 0);
      const out = {
        players: conns.size, ambient: bots.size, sockets: sockets.size, ticks: t.length,
        tickMs: { p50: +q(0.5).toFixed(3), p99: +q(0.99).toFixed(3), max: +(t[t.length - 1] || 0).toFixed(3) },
        msgsIn: stats.msgsIn, msgsOut: stats.msgsOut, bytesIn: stats.bytesIn, bytesOut: stats.bytesOut,
        snapshots: stats.snapshots, snapBytes: stats.snapBytes, snapEntries: stats.snapEntries,
        corrections: stats.corrections, violations: stats.violations, rateDrops: stats.rateDrops, closes: { ...stats.closes },
      };
      if (reset) {
        for (const k of ['msgsIn', 'msgsOut', 'bytesIn', 'bytesOut', 'snapshots', 'snapBytes', 'snapEntries', 'corrections', 'violations', 'rateDrops']) stats[k] = 0;
        stats.closes = {}; stats.tickMs = [];
      }
      return out;
    },

    start() {
      hub._tickTimer = setInterval(tickOnce, 1000 / TICK_HZ);
      hub._sweepTimer = setInterval(sweep, timing.sweepMs);
      hub._pingTimer = setInterval(pingAll, timing.pingMs);
    },

    async close() {
      closing = true;
      clearInterval(hub._tickTimer); clearInterval(hub._sweepTimer); clearInterval(hub._pingTimer);
      // the simulation stops first (no new bots); hub.ambient.close() below closes the talk layer (A2), which may close the sim again
      try { hub.sim?.close?.(); } catch (e) { hub.log('ambient_error', { where: 'sim_close', err: e.stack }); }
      for (const c of [...sockets]) closeConn(c, CLOSE.shutdown, 'restart', 'shutdown');
      try { await hub.ambient?.close?.(); } catch (e) { hub.log('ambient_error', { where: 'close', err: e.stack }); }
      try { await fly?.close?.(); } catch (e) { hub.log('fly_error', { where: 'close', err: e.stack }); }
      try { await hunt?.close?.(); } catch (e) { hub.log('hunt_error', { where: 'close', err: e.stack }); }
      try { await chat?.close?.(); } catch (e) { hub.log('chat_error', { where: 'close', err: e.stack }); }
      try { profiles?.close?.(); } catch (e) { hub.log('profiles_error', { where: 'close', err: e.stack }); }
    },
  };

  // ---------- helpers ----------
  function ownerOf(conn) {
    return conn.account?.pid ? `pid:${conn.account.pid}` : `conn:${conn.ownerNonce}`;
  }
  function applyClampedLook(conn, lk) {
    let out = validLook(lk);
    if (!out) return null;
    delete out.acc; // WARDROBE: worn accessories are the server's to set (hub.setLook); a client's are dropped here
    if (hunt?.clampLook) { try { out = hunt.clampLook(conn, out) || out; } catch (e) { hub.log('hunt_error', { where: 'clampLook', err: e.stack }); } }
    if (cfg.onboardEnabled) {
      out = normalizePlayerLook(out, { allowUnrOutfit: !!chat?.isUnrConn?.(conn) }) || out;
    } else if (out.outfit === 'unr' && !chat?.isUnrConn?.(conn)) {
      out = { ...out };
      delete out.outfit;
    }
    if (conn.look?.acc) {
      const keep = chat?.isUnrConn?.(conn) ? conn.look.acc : conn.look.acc.filter((id) => !isUnrAcc(id));
      if (keep.length) out = { ...out, acc: keep };
    }
    return out;
  }
  function originAllowed(origin, ip) {
    if (!origin) return isLoopback(ip); // non-browser clients (load test, tools) only from this machine
    return cfg.allowedOrigins.includes(origin);
  }

  function err(conn, code, extra) {
    if (!conn.errBucket.take(now())) return;
    hub.send(conn, extra ? { t: 'err', code, ...extra } : { t: 'err', code });
  }

  function gone(conn) { return conn.closing || conn.closed; }

  // Takes a connection out of play the moment the server decides to close it, without waiting for the close
  // handshake: no further frames are handled, it stops counting toward MAX_CONNECTIONS / MAX_PER_IP, and a
  // welcomed player leaves the world (others get `leave`). Idempotent; onClose calls it too.
  function retire(conn) {
    conn.closing = true;
    if (conn.onMsg) { conn.ws.off('message', conn.onMsg); conn.onMsg = null; }
    if (conn.counted) {
      conn.counted = false;
      sockets.delete(conn);
      const n = (perIp.get(conn.capKey) || 1) - 1;
      if (n <= 0) perIp.delete(conn.capKey); else perIp.set(conn.capKey, n);
    }
    if (conn.phase === 'funnel') {
      // a funnel load probe (never a player): the funnel decides whether this close was a failure
      try { hub.funnel?.onPreHelloClose?.(conn); } catch (e) { hub.log('stats_error', { where: 'funnel_close', err: String(e?.message || e).slice(0, 200) }); }
      return;
    }
    if (conn.phase !== 'live' || conns.get(conn.id) !== conn) {
      // closed during hello after chat/hunt attached it (e.g. no_name or concurrent replace): let it go there too
      if (conn.account) { try { chat?.onLeave?.(conn); } catch (e) { hub.log('chat_error', { where: 'onLeave', err: e.stack }); } }
      if (conn.meta?.hunt?.holder) { try { hunt?.onLeave?.(conn); } catch (e) { hub.log('hunt_error', { where: 'onLeave', err: e.stack }); } }
      return;
    }
    conns.delete(conn.id);
    freeId(conn.id);
    if (tokenOwner.get(conn.resume) === conn) tokenOwner.delete(conn.resume);
    if ((conn.replaced && !conn.sameTabReconnect) || conn.visitor) names.release(conn.name, conn.nameOwner); // moved to new socket, or transient visitor nameplate
    else names.hold(conn.name, conn.resume, now(), conn.nameOwner, !!conn.customName);
    const leave = JSON.stringify({ t: 'leave', id: conn.id });
    for (const c of conns.values()) {
      if (!c.known.delete(conn.id)) continue;
      c.visibleWhisperTargets?.delete(conn.id);
      if (c.ws.readyState === WS_OPEN) { c.ws.send(leave); stats.msgsOut++; stats.bytesOut += leave.length; }
    }
    try { chat?.onLeave?.(conn); } catch (e) { hub.log('chat_error', { where: 'onLeave', err: e.stack }); }
    try { fly?.onLeave?.(conn); } catch (e) { hub.log('fly_error', { where: 'onLeave', err: e.stack }); }
    try { hunt?.onLeave?.(conn); } catch (e) { hub.log('hunt_error', { where: 'onLeave', err: e.stack }); }
    for (const fn of [...leaveHooks]) {
      try { fn(conn); } catch (e) { hub.log('leave_hook_error', { where: 'onLeave', err: e.stack }); }
    }
    hub.log('leave', { id: conn.id, name: conn.name, reason: conn.closeReason || 'peer' });
  }

  function closeConn(conn, closeCode, errCode, reason) {
    if (gone(conn)) return conn;
    conn.closeReason = reason || errCode || String(closeCode);
    if (errCode && conn.ws.readyState === WS_OPEN) {
      const s = JSON.stringify({ t: 'err', code: errCode });
      conn.ws.send(s); stats.msgsOut++; stats.bytesOut += s.length;
    }
    retire(conn);
    try { conn.ws.close(closeCode, String(reason || '').slice(0, 60)); } catch { conn.ws.terminate(); }
    // a peer that ignores the close handshake is dropped after a short grace (it no longer counts meanwhile)
    const t = setTimeout(() => { if (conn.ws.readyState !== 3) conn.ws.terminate(); }, timing.closeGraceMs);
    t.unref?.();
    return conn;
  }

  function terminate(conn, reason) {
    if (gone(conn)) return;
    conn.closeReason = reason;
    retire(conn);
    conn.ws.terminate();
  }

  function dropSlow(conn) {
    if (gone(conn)) return;
    hub.log('kick_slow', { id: conn.id, buffered: conn.ws.bufferedAmount });
    terminate(conn, 'slow');
  }

  function violation(conn, code, weight = 1, extra, silent = false) {
    const t = now();
    conn.vscore = Math.max(0, conn.vscore - (t - conn.vAt) / timing.violationDecayMs) + weight;
    conn.vAt = t;
    stats.violations++;
    if (conn.vscore >= timing.violationLimit) {
      hub.log('violation_close', { id: conn.id, ip: logIp(conn.ip), last: code });
      closeConn(conn, CLOSE.violation, 'violation', 'violation');
      return;
    }
    if (!silent) err(conn, code, extra);
  }

  // Entity ids (u16 in snapshots, 1..65535) are drawn at random from the free ones, for players and ambient players
  // alike: a sequential allocator gave warm-start bots the low block 1..N after every restart and ordered everyone
  // by arrival (launch review, Neon H1). Ids are never handed out in sequence.
  // A freed id rests for ID_QUARANTINE_MS before it can be drawn again, so a playerId still on screen (a chat line, a
  // report dialog) does not point at a newcomer.
  function allocId() {
    const t = now();
    const free = (id, quarantine) => !conns.has(id) && !bots.has(id) && !(quarantine && freedIds.has(id) && t - freedIds.get(id) < ID_QUARANTINE_MS);
    for (let i = 0; i < 64; i++) {
      const id = randomInt(1, 65536);
      if (free(id, true)) return id;
    }
    // almost full: scan from a random start (a resting id only when nothing else is left)
    const start = randomInt(1, 65536);
    for (const q of [true, false]) {
      for (let i = 0; i < 65535; i++) {
        const id = ((start - 1 + i) % 65535) + 1;
        if (free(id, q)) return id;
      }
    }
    return 0;
  }
  function freeId(id) {
    if (!id) return;
    freedIds.delete(id); freedIds.set(id, now());
  }

  // ---------- inbound ----------
  function onMessage(conn, data, isBinary) {
    if (gone(conn)) return;
    const t = now();
    const len = data.length ?? data.byteLength ?? 0;
    conn.lastMsgAt = t; conn.bytesIn += len;
    stats.msgsIn++; stats.bytesIn += len;
    try {
      if (isBinary) return violation(conn, 'invalid', 1, { m: 'binary' });
      if (!conn.buckets['*'].take(t)) { stats.rateDrops++; return violation(conn, 'rate', 0.5); }
      let msg;
      try { msg = JSON.parse(data.toString('utf8')); } catch { return violation(conn, 'invalid', 1, { m: 'json' }); }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.t !== 'string' || msg.t.length > 24) {
        return violation(conn, 'invalid', 1, { m: 'shape' });
      }
      const type = msg.t;
      if (conn.phase === 'hello') {
        if (type !== 'hello') {
          if (hub.funnel && FUNNEL_PRE_TYPES.has(type)) return onFunnelPre(conn, msg, t);
          return closeConn(conn, CLOSE.violation, 'hello', 'no_hello');
        }
        return void onHello(conn, msg).catch((e) => {
          hub.log('server_error', { where: 'hello', err: e.stack });
          closeConn(conn, CLOSE.violation, 'server', 'hello_error');
        });
      }
      if (conn.phase === 'funnel') {
        if (hub.funnel && FUNNEL_PRE_TYPES.has(type)) return onFunnelPre(conn, msg, t);
        return closeConn(conn, CLOSE.violation, 'hello', 'funnel_violation');
      }
      if (conn.phase !== 'live') return; // joining: the client should wait for welcome
      switch (type) {
        case 's': return onState(conn, msg, t);
        case 'tp': return onTeleport(conn, msg, t);
        case 'look': return onLook(conn, msg, t);
        case 'name': return onName(conn, msg, t);
        case 'em': return onEmote(conn, msg, t);
        case 'ph': return onPhrase(conn, msg, t);
        case 'lv': return onLevel(conn, msg, t);
        case 'hello': return violation(conn, 'invalid', 1, { m: 'hello_twice' });
        default:
          if (type === BROOM_TYPE) return onFly(conn, msg, t);
          if (chatTypes.has(type)) return onChat(conn, msg, t);
          if (huntTypes.has(type)) return onHunt(conn, msg, t);
          if (HUNT_TYPES_FALLBACK.has(type)) return err(conn, 'disabled', { m: type }); // no hunt module loaded
          if (ERRAND_TYPES.has(type)) return err(conn, 'disabled', { m: type }); // no errands module attached
          if (QF_FALLBACK.has(type)) return err(conn, 'disabled', { m: type }); // no quadfun module attached
          return violation(conn, 'invalid', 1, { m: 'unknown' });
      }
    } catch (e) {
      hub.log('server_error', { where: 'message', id: conn.id, err: e.stack });
      err(conn, 'server');
    }
  }

  // A funnel load probe frame before (instead of) hello: at most FUNNEL_PRE_MAX_FRAMES per socket; the socket never
  // becomes a player (never in conns, no join/leave). server/stats/funnel.js validates and counts.
  function onFunnelPre(conn, msg, t) {
    conn.funnelFrames = (conn.funnelFrames || 0) + 1;
    if (conn.funnelFrames > FUNNEL_PRE_MAX_FRAMES) return closeConn(conn, CLOSE.violation, 'hello', 'funnel_violation');
    conn.phase = 'funnel';
    try { hub.funnel.handlePreHello(conn, msg, t); } catch (e) { hub.log('stats_error', { where: 'funnel_pre', err: String(e?.message || e).slice(0, 200) }); }
  }

  function limited(conn, type, t) {
    if (conn.buckets[type].take(t)) return false;
    stats.rateDrops++;
    violation(conn, 'rate', 0.25, { m: type });
    return true;
  }

  // Resolve an account's stored generated name without allowing two distinct online players/bots to share one name.
  // Same-account multi-tab keeps its own name (same ownerKey `pid:<id>`); collisions suffix via resolveUnique or generate.
  function resolveAccountName(raw, t, ownerKey, lookG) {
    if (typeof raw !== 'string' || !validName(raw)) return null;
    const u = names.resolveUnique(raw, t, ownerKey);
    if (u) return u;
    const gen = names.generate(t, lookG);
    return gen ? { name: gen, suffixed: true } : null;
  }

  function fireRename(conn, requestedName) {
    for (const fn of renameHooks) {
      try { fn(conn, requestedName); } catch (e) { hub.log('ambient_error', { where: 'rename', err: e.stack }); }
    }
  }

  async function onHello(conn, msg) {
    conn.phase = 'joining';
    conn.showWhisperTargets = msg.showWhisperTargets === true;
    if (msg.v !== PROTOCOL_VERSION) return closeConn(conn, CLOSE.version, 'version', 'version');
    const look = validLook(msg.look);
    if (!look) return closeConn(conn, CLOSE.violation, 'invalid', 'bad_look');
    delete look.acc; // WARDROBE: never from a client (the server derives it from the worn pieces)
    if (msg.resume !== undefined && (typeof msg.resume !== 'string' || msg.resume.length > 64)) return closeConn(conn, CLOSE.violation, 'invalid', 'bad_resume');
    if (msg.auth !== undefined && (typeof msg.auth !== 'string' || msg.auth.length > 128)) return closeConn(conn, CLOSE.violation, 'invalid', 'bad_auth');
    if (msg.tabId !== undefined && (typeof msg.tabId !== 'string' || msg.tabId.length > 64)) return closeConn(conn, CLOSE.violation, 'invalid', 'bad_tab');
    if (msg.name !== undefined && (typeof msg.name !== 'string' || msg.name.length > NAME_RAW_MAX)) return closeConn(conn, CLOSE.violation, 'invalid', 'bad_name');
    conn.tabId = typeof msg.tabId === 'string' && msg.tabId.length > 0 ? msg.tabId : null;
    const lookEdited = msg.lookEdited === true;
    conn.look = look;
    // level: any integer is clamped to 1..MAX_LEVEL; anything else is level 1 (Part E)
    conn.level = Number.isInteger(msg.level) ? Math.max(1, Math.min(MAX_LEVEL, msg.level)) : 1;

    if (chat?.onHello) {
      let refusal = null;
      try { refusal = await chat.onHello(conn, msg); } catch (e) { hub.log('chat_error', { where: 'onHello', err: e.stack }); conn.account = null; }
      if (gone(conn)) return;
      if (refusal && typeof refusal.code === 'string') return closeConn(conn, CLOSE.kicked, refusal.code.slice(0, 24), 'refused');
    }
    if (gone(conn) || closing) return;
    // hunt (docs/HUNT.md): the holder (account or guest bag), looks clamped to what it unlocked, welcome.hunt
    let huntW = null;
    if (hunt?.onHello) {
      try { huntW = hunt.onHello(conn, msg, now()); } catch (e) { hub.log('hunt_error', { where: 'onHello', err: e.stack }); }
    }
    if (gone(conn) || closing) return;
    {
      const clamped = applyClampedLook(conn, conn.look);
      if (clamped) conn.look = clamped;
    }

    const t = now();
    const id = allocId();
    if (!id) return closeConn(conn, CLOSE.full, 'full', 'no_name');
    const pid = conn.account?.pid || null;
    const ownerKey = ownerOf(conn);

    let name = null;
    let resumed = false;
    if (typeof msg.resume === 'string') {
      const owner = tokenOwner.get(msg.resume);
      if (owner && owner !== conn && !gone(owner)) {
        // Only take over a live socket's name if it is a guest or belongs to the same signed-in account.
        if (!owner.account?.pid || owner.account.pid === pid) {
          name = owner.name;
          conn.baseName = owner.baseName || null;
          conn.customName = !!owner.customName;
          owner.replaced = true;
          tokenOwner.delete(msg.resume);
          const sameTab = !!(owner.tabId && conn.tabId && owner.tabId === conn.tabId);
          if (sameTab) closeConn(owner, 1000, null, 'reconnect');
          else closeConn(owner, CLOSE.replaced, 'replaced', 'replaced');
        }
      } else {
        const heldCustom = names.isHeldCustom(msg.resume);
        name = names.resume(msg.resume, t, pid);
        if (name && heldCustom) conn.customName = true;
      }
      resumed = !!name;
    }

    let welcomeProfile = null;
    let nameAdjusted = null;
    let nameRejected = null;
    const lookG = bodyGender(conn.look);

    if (cfg.onboardEnabled) {
      let saved = null;
      if (pid && profiles) {
        try { saved = profiles.get(pid); } catch (e) { hub.log('profiles_error', { where: 'hello_get', err: e.stack }); }
      }
      if (saved && isValidDisplayName(saved.name)) {
        const u = names.resolveUnique(saved.name, t, ownerKey);
        if (u) {
          name = u.name;
          conn.baseName = saved.name;
          conn.customName = !isLegacyGuestName(saved.name);
          if (u.suffixed) nameAdjusted = 'suffixed';
        }
        if (!name) {
          const acctName = conn.account?.displayName;
          if (acctName !== undefined && acctName !== null && validName(acctName)) {
            const uAcct = resolveAccountName(acctName, t, ownerKey, lookG);
            if (uAcct) name = uAcct.name;
          }
        }
        if (!name) name = names.generate(t, lookG);
        if (!lookEdited) {
          const clamped = applyClampedLook(conn, saved.look);
          if (clamped) conn.look = clamped;
        } else if (profiles) {
          try { profiles.updateLook(pid, conn.look); } catch (e) { hub.log('profiles_error', { where: 'hello_updateLook', err: e.stack }); }
        }
        if (name) welcomeProfile = { pid, name, look: conn.look, saved: true };
      } else {
        if (!pid && !resumed && msg.visitor === true) {
          let vName = names.free('Visitor', t, ownerKey) ? 'Visitor' : null;
          if (!vName) {
            for (let n = 2; n <= 999; n++) {
              const cand = `Visitor ${n}`;
              if (names.free(cand, t, ownerKey)) { vName = cand; break; }
            }
          }
          if (vName) {
            name = vName;
            conn.visitor = true;
          }
        }
        const requested = !conn.visitor && !resumed && typeof msg.name === 'string' && msg.name.trim() !== '' ? msg.name : null;
        if (requested) {
          const check = validateCustomName(requested);
          if (check.ok) {
            const u = names.resolveUnique(check.name, t, ownerKey);
            if (u) {
              name = u.name;
              conn.baseName = check.name;
              conn.customName = true;
              if (u.suffixed) nameAdjusted = 'suffixed';
            }
          } else {
            nameRejected = check.code;
          }
        }
        if (!name) {
          const acctName = conn.account?.displayName;
          if (acctName !== undefined && acctName !== null) {
            if (validName(acctName)) {
              const uAcct = resolveAccountName(acctName, t, ownerKey, lookG);
              if (uAcct) name = uAcct.name;
            } else {
              hub.log('warn_account_name_refused', { id });
            }
          }
        }
        if (!name) name = names.generate(t, lookG);
        if (pid && profiles && (conn.customName || lookEdited) && name) {
          const saveName = conn.baseName || (validName(conn.account?.displayName) ? conn.account.displayName : null) || name;
          if (isValidDisplayName(saveName)) {
            try { profiles.save(pid, { name: saveName, look: conn.look }); } catch (e) { hub.log('profiles_error', { where: 'hello_save', err: e.stack }); }
            welcomeProfile = { pid, name, look: conn.look, saved: true };
          }
        }
      }
    } else {
      // signed-in account (S2): its stored name wins over a guest name, resolved uniquely so no two online people share one
      const acctName = conn.account?.displayName;
      if (acctName !== undefined && acctName !== null) {
        if (validName(acctName)) {
          const uAcct = resolveAccountName(acctName, t, ownerKey, lookG);
          if (uAcct) name = uAcct.name;
        } else {
          hub.log('warn_account_name_refused', { id });
        }
      }
      if (!name) name = names.generate(t, lookG);
    }

    if (!name) { freeId(id); return closeConn(conn, CLOSE.full, 'full', 'no_name'); }
    names.claim(name, ownerKey, t);
    conn.id = id; conn.name = name; conn.nameOwner = ownerKey;
    conn.resume = newToken();
    tokenOwner.set(conn.resume, conn);
    conn.phase = 'live';
    conns.set(id, conn);
    const welcome = {
      t: 'welcome', id, name, resume: conn.resume, features: { ...hub.features }, tick: TICK_HZ, serverTime: Date.now(), count: hub.online(),
    };
    if (welcomeProfile) welcome.profile = welcomeProfile;
    if (nameAdjusted) welcome.nameAdjusted = nameAdjusted;
    if (nameRejected) welcome.nameRejected = nameRejected;
    // the server's own weather reading (A2, server/ambient); left out when there is none
    let weather = null;
    try { weather = hub.ambient?.weather?.() ?? null; } catch (e) { hub.log('ambient_error', { where: 'weather', err: e.stack }); }
    if (weather !== null && weather !== undefined) welcome.weather = weather;
    if (huntW?.hunt) welcome.hunt = huntW.hunt;
    if (huntW?.bagToken) welcome.bagToken = huntW.bagToken;
    hub.send(conn, welcome);
    hub.log('join', { id, name, ip: logIp(conn.ip), resumed, account: !!conn.account });
    for (const fn of joinHooks) {
      try { fn(conn); } catch (e) { hub.log('ambient_error', { where: 'join', err: e.stack }); }
    }
  }

  function onState(conn, msg, t) {
    if (limited(conn, 's', t)) return;
    const st = validState(msg);
    if (!st || (msg.seq !== undefined && (!Number.isInteger(msg.seq) || msg.seq < 0 || msg.seq > 0xffffffff))) {
      return violation(conn, 'invalid', 1, { m: 's' });
    }
    const first = !conn.mv.pos;
    // the hunt (server/hunt/index.js firstState): a holder's new connection carries the holder's remaining distance
    // credit (a socket boundary renews nothing). {hb, vb}: it starts where it says, with that credit; {from, hb, vb}: a
    // hop farther than legal travel inside the holder's teleport cooldown starts where the holder was, and the state is
    // then budgeted from there like any other; null: a fresh start (no trail, or a hop that counts as a teleport)
    let carry = null;
    if (first && hunt?.firstState) {
      try {
        const f = hunt.firstState(conn, st, t);
        if (f?.from) { conn.mv.pos = { x: f.from.x, y: f.from.y, z: f.from.z }; conn.mv.at = t; }
        if (f && Number.isFinite(f.hb) && Number.isFinite(f.vb)) carry = f;
        if (f?.from && carry) { conn.mv.hb = credit(carry.hb, H_BUDGET_MAX); conn.mv.vb = credit(carry.vb, V_BUDGET_MAX); carry = null; }
      } catch (e) { hub.log('hunt_error', { where: 'firstState', err: e.stack }); }
    }
    const r = applyState(conn.mv, st, t);
    if (carry) { conn.mv.hb = credit(carry.hb, H_BUDGET_MAX); conn.mv.vb = credit(carry.vb, V_BUDGET_MAX); }
    conn.pos.x = r.x; conn.pos.y = r.y; conn.pos.z = r.z;
    if (!conn.entry) conn.entry = { id: conn.id, x: 0, y: 0, z: 0, heading: 0, speed: 0, state: 0 };
    const e = conn.entry;
    e.x = r.x; e.y = r.y; e.z = r.z; e.heading = st.heading; e.speed = st.speed; e.state = st.state;
    conn.ready = true;
    if (r.corrected) {
      stats.corrections++;
      if (t - conn.lastYouAt >= timing.youMinMs) {
        conn.lastYouAt = t;
        hub.send(conn, { t: 'you', p: [round1(r.x), round1(r.y), round1(r.z)] });
      }
    }
    // the hunt sees only accepted positions (after the clamp above), never what the client claimed
    if (hunt?.onState) {
      try { hunt.onState(conn, r, first, t); } catch (e) { hub.log('hunt_error', { where: 'onState', err: e.stack }); }
    }
    for (const fn of stateHooks) {
      try { fn(conn, r, first, t); } catch (e) { hub.log('state_hook_error', { where: 'onState', err: e.stack }); }
    }
  }

  function onTeleport(conn, msg, t) {
    if (limited(conn, 'tp', t)) return;
    const r = requestTeleport(conn.mv, msg.to, t);
    if (r === 'invalid') return violation(conn, 'invalid', 1, { m: 'tp' });
    if (r === 'cooldown') { stats.rateDrops++; return err(conn, 'rate', { m: 'tp' }); }
  }

  function onLook(conn, msg, t) {
    if (limited(conn, 'look', t)) return;
    const look = applyClampedLook(conn, msg.look);
    if (!look) return violation(conn, 'invalid', 1, { m: 'look' });
    conn.look = look;
    if (cfg.onboardEnabled && conn.account?.pid && profiles) {
      try {
        if (!profiles.updateLook(conn.account.pid, look)) {
          const saveName = conn.baseName || (validName(conn.account.displayName) ? conn.account.displayName : null) || conn.name;
          if (isValidDisplayName(saveName)) {
            profiles.save(conn.account.pid, { name: saveName, look });
          }
        }
      } catch (e) { hub.log('profiles_error', { where: 'onLook', err: e.stack }); }
      // Keep sibling tabs of the same signed-in account in sync so later renames do not hold a stale look.
      for (const sib of conns.values()) {
        if (sib === conn || sib.account?.pid !== conn.account.pid) continue;
        sib.look = look;
        refreshJoin(sib);
        hub.send(sib, { t: 'profile', pid: conn.account.pid, name: sib.name, look, saved: true });
      }
    }
    refreshJoin(conn);
  }

  function onName(conn, msg, t) {
    if (!cfg.onboardEnabled) return err(conn, 'disabled', { m: 'name' });
    if (conn.visitor && !conn.account) return hub.send(conn, { t: 'name', ok: false, code: 'auth_required' });
    if (limited(conn, 'name', t)) return;
    if (typeof msg.name !== 'string' || msg.name.length > NAME_RAW_MAX) return violation(conn, 'invalid', 1, { m: 'name' });
    const check = validateCustomName(msg.name);
    if (!check.ok) return hub.send(conn, { t: 'name', ok: false, code: check.code });
    const ownerKey = ownerOf(conn);
    const prevOwner = conn.nameOwner;
    const prevName = conn.name;
    let u;
    if (prevOwner && prevOwner !== ownerKey) {
      names.release(prevName, prevOwner);
      u = names.resolveUnique(check.name, t, ownerKey);
      if (!u) {
        names.claim(prevName, prevOwner, t);
        return hub.send(conn, { t: 'name', ok: false, code: 'taken' });
      }
      names.claim(u.name, ownerKey, t);
      conn.nameOwner = ownerKey;
      if (u.name !== conn.name) {
        conn.name = u.name;
        refreshJoin(conn);
      }
    } else {
      u = names.resolveUnique(check.name, t, ownerKey);
      if (!u) return hub.send(conn, { t: 'name', ok: false, code: 'taken' });
      if (u.name !== conn.name) {
        names.release(conn.name, ownerKey);
        names.claim(u.name, ownerKey, t);
        conn.name = u.name;
        refreshJoin(conn);
      }
    }
    conn.baseName = check.name;
    conn.customName = true;
    if (conn.account?.pid && profiles) {
      // Update name in place when a profile row already exists so a sibling tab's newer look is never clobbered.
      try {
        if (!profiles.updateName(conn.account.pid, check.name)) {
          profiles.save(conn.account.pid, { name: check.name, look: conn.look });
        }
      } catch (e) { hub.log('profiles_error', { where: 'onName', err: e.stack }); }
      for (const sib of conns.values()) {
        if (sib === conn || sib.account?.pid !== conn.account.pid) continue;
        if (sib.name !== u.name) {
          names.release(sib.name, sib.nameOwner);
          names.claim(u.name, ownerKey, t);
          sib.name = u.name; sib.baseName = check.name; sib.customName = true; sib.nameOwner = ownerKey;
          refreshJoin(sib);
          hub.send(sib, { t: 'profile', pid: conn.account.pid, name: sib.name, look: sib.look, saved: true });
        }
      }
    }
    hub.send(conn, { t: 'name', ok: true, name: conn.name, adjusted: u.suffixed ? 'suffixed' : null });
    hub.log('name_change', { id: conn.id, name: conn.name, suffixed: u.suffixed });
  }

  function onEmote(conn, msg, t) {
    if (limited(conn, 'em', t)) return;
    if (typeof msg.e !== 'string' || !EMOTES.includes(msg.e)) return violation(conn, 'invalid', 1, { m: 'em' });
    sendNear(conn, { t: 'em', id: conn.id, e: msg.e });
    expressed(conn, msg);
  }

  // {t:'lv', level}: only old + 1, at most one per LEVEL_UP_MIN_MS; anything else is ignored without an error
  function onLevel(conn, msg, t) {
    if (!conn.buckets.lv.take(t)) { stats.rateDrops++; return violation(conn, 'rate', 0.25, null, true); }
    if (msg.level !== conn.level + 1 || msg.level > MAX_LEVEL || t - conn.lastLvAt < LEVEL_UP_MIN_MS) return;
    conn.level = msg.level; conn.lastLvAt = t;
    hub.broadcast({ t: 'lv', id: conn.id, level: conn.level }, (c) => c !== conn && c.known.has(conn.id));
  }

  function onPhrase(conn, msg, t) {
    if (limited(conn, 'ph', t)) return;
    if (!Number.isInteger(msg.i) || msg.i < 0 || msg.i >= PHRASES.length) return violation(conn, 'invalid', 1, { m: 'ph' });
    sendNear(conn, { t: 'ph', id: conn.id, i: msg.i });
    expressed(conn, msg);
  }

  function expressed(conn, msg) {
    for (const fn of exprHooks) {
      try { fn(conn, msg); } catch (e) { hub.log('ambient_error', { where: 'expression', err: e.stack }); }
    }
  }

  function sendNear(conn, obj) {
    const near = hub.nearby(conn, NEAR_RADIUS);
    if (!near.length) return;
    const set = new Set(near);
    for (const c of near) ensureKnown(c, conn);
    hub.broadcast(obj, (c) => set.has(c));
  }

  function onChat(conn, msg, t) {
    // a signed-in connection's sign-out always reaches the chat module, which revokes the session: this gate never
    // answers it "disabled" (everything switched off at run time) or "rate" (review of #171, wave 2). Once signed out the
    // connection has no account, so a second one is gated like any other message.
    const out = msg.t === 'auth_logout' && !!conn.account;
    if (!chat || (!out && !hub.features.chat && !hub.features.pm && !hub.features.stream && !hub.features.auth)) return err(conn, 'disabled', { m: msg.t });
    if (!out && limited(conn, 'chat', t)) return;
    try {
      const p = chat.onMessage(conn, msg);
      if (p && typeof p.catch === 'function') p.catch((e) => { hub.log('chat_error', { where: 'onMessage', err: e.stack }); err(conn, 'server'); });
    } catch (e) {
      hub.log('chat_error', { where: 'onMessage', err: e.stack });
      err(conn, 'server');
    }
  }

  function onHunt(conn, msg, t) {
    if (limited(conn, 'hunt', t)) return;
    try { hunt.onMessage(conn, msg); } catch (e) { hub.log('hunt_error', { where: 'onMessage', err: e.stack }); err(conn, 'server'); }
  }

  function onFly(conn, msg, t) {
    if (!fly) return err(conn, 'disabled', { m: msg.t });
    if (limited(conn, 'broom', t)) return;
    let ok = true;
    try { ok = fly.onMessage(conn, msg, t) !== false; } catch (e) { hub.log('fly_error', { where: 'onMessage', err: e.stack }); return err(conn, 'server'); }
    if (!ok) return violation(conn, 'invalid', 1, { m: BROOM_TYPE });
  }

  function onClose(conn, code) {
    if (conn.closed) return;
    conn.closed = true;
    if (!conn.closeReason) conn.closeReason = `peer_${code}`;
    stats.closes[conn.closeReason] = (stats.closes[conn.closeReason] || 0) + 1;
    retire(conn);
  }

  // ---------- outbound ----------
  function presenceJoin(other) {
    const join = { t: 'join', id: other.id, name: other.name, look: other.look, level: other.level };
    if (chat?.verifiedFor?.(other)) join.verified = true; // server/chat/verified.js: signed in with a UNR address
    return join;
  }

  function sendJoin(recipient, other, onlyChangedAddress = false) {
    const join = presenceJoin(other);
    if (recipient.showWhisperTargets && conns.get(other.id) === other) {
      const address = chat?.whisperTargetFor?.(other, recipient) || undefined;
      // A no-op refresh must not reveal which character is linked to a hidden account.
      if (onlyChangedAddress && recipient.visibleWhisperTargets?.get(other.id) === address) return;
      if (address) {
        (recipient.visibleWhisperTargets ||= new Map()).set(other.id, address);
        join.whisperTarget = address;
      } else recipient.visibleWhisperTargets?.delete(other.id);
    }
    hub.send(recipient, join);
  }

  function refreshJoin(other, socialOnly = false) {
    if (conns.get(other.id) !== other) return;
    if (!socialOnly) {
      hub.broadcast(presenceJoin(other), c => !c.showWhisperTargets && c.known.has(other.id));
    }
    for (const c of conns.values()) {
      if (c.showWhisperTargets && c.known.has(other.id)) sendJoin(c, other, socialOnly);
    }
  }

  function ensureKnown(recipient, other) {
    if (recipient.known.has(other.id)) return;
    recipient.known.add(other.id);
    sendJoin(recipient, other);
  }

  function tickOnce() {
    const t0 = performance.now();
    tick++;
    for (const fn of tickHooks) {
      try { fn(now()); } catch (e) { hub.log('ambient_error', { where: 'tick', err: e.stack }); }
    }
    grid.clear();
    // players and ambient players in one list, shuffled every tick: the order of snapshot entries, of grid cells and
    // of join frames never separates sockets from bots (launch review, Neon H1)
    const ready = [];
    for (const c of conns.values()) if (c.ready) ready.push(c);
    for (const b of bots.values()) ready.push(b);
    for (let i = ready.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const x = ready[i]; ready[i] = ready[j]; ready[j] = x; }
    for (const x of ready) grid.insert(x);
    const timeMs = Date.now();
    for (const c of conns.values()) {
      const ws = c.ws;
      if (ws.readyState !== WS_OPEN) continue;
      if (ws.bufferedAmount > timing.snapSkipBytes) { if (ws.bufferedAmount > timing.killBytes) dropSlow(c); continue; }
      const far = (tick + c.id) % FAR_EVERY === 0;
      const sel = selectInterest(c, grid, ready, far);
      if (!sel.length && !far) continue;
      const entries = new Array(sel.length);
      for (let i = 0; i < sel.length; i++) { ensureKnown(c, sel[i]); entries[i] = sel[i].entry; }
      const buf = encodeSnapshot(entries, timeMs);
      ws.send(buf, { binary: true });
      stats.msgsOut++; stats.bytesOut += buf.byteLength; stats.snapshots++; stats.snapBytes += buf.byteLength; stats.snapEntries += entries.length;
    }
    const t = now();
    if (t - lastCountAt >= timing.countEveryMs) {
      const banners = {};
      const add = (c) => { const b = c.look?.banner; if (Number.isInteger(b) && b !== NO_BANNER) banners[b] = (banners[b] || 0) + 1; };
      for (const c of conns.values()) add(c);
      for (const c of bots.values()) add(c);
      const n = hub.online();
      const key = `${n}|${JSON.stringify(banners)}`;
      if (key !== lastCountKey) {
        lastCountKey = key; lastCountAt = t;
        hub.broadcast({ t: 'count', n, banners });
      }
    }
    const ms = performance.now() - t0;
    stats.tickMs.push(ms);
    if (stats.tickMs.length > 6000) stats.tickMs.splice(0, 3000);
  }

  function sweep() {
    const t = now();
    for (const c of [...sockets]) {
      if (gone(c)) continue;
      if (c.phase === 'funnel') { if (t - c.openedAt > timing.funnelTimeoutMs) closeConn(c, 1000, null, 'funnel_timeout'); }
      else if (c.phase !== 'live' && t - c.openedAt > timing.helloTimeoutMs) closeConn(c, CLOSE.violation, 'hello', 'hello_timeout');
      else if (t - c.lastMsgAt > timing.idleMs) closeConn(c, CLOSE.idle, 'idle', 'idle');
    }
    names.sweep(t);
    for (const [id, at] of freedIds) { if (t - at < ID_QUARANTINE_MS) break; freedIds.delete(id); }
  }

  function pingAll() {
    for (const c of [...sockets]) {
      if (gone(c)) continue;
      if (c.awaitPong) {
        c.missedPongs++;
        if (c.missedPongs >= 2) { terminate(c, 'no_pong'); continue; }
      }
      c.awaitPong = true;
      try { c.ws.ping(); } catch { /* socket closing */ }
    }
  }

  return hub;
}

// {chat, pm, stream, auth, openSignup?, signupCompact?} as booleans; a source without `stream` (or `auth`) keeps the previous value.
// openSignup and signupCompact are omitted when false to keep default wire shape identical. playFirst (PLAY_FIRST) likewise.
function pickFeatures(f, prev = {}) {
  const out = {
    chat: !!f?.chat, pm: !!f?.pm, stream: f && 'stream' in f ? !!f.stream : !!prev.stream,
    auth: f && 'auth' in f ? !!f.auth : !!prev.auth,
  };
  const open = f && 'openSignup' in f ? !!f.openSignup : !!prev.openSignup;
  if (open) out.openSignup = true;
  const compact = f && 'signupCompact' in f ? !!f.signupCompact : !!prev.signupCompact;
  if (compact) out.signupCompact = true;
  if (prev.playFirst) out.playFirst = true; // the server's own switch (createHub): no source changes it
  return out;
}

// PLAY_FIRST (docs/designs/play-first.md): cfg.playFirst from loadConfig, else the raw environment (test configs)
function playFirstOn(cfg) { return cfg?.playFirst != null ? !!cfg.playFirst : isPlayFirstOn(cfg?.env || {}); }

function round1(v) { return Math.round(v * 10) / 10; }
