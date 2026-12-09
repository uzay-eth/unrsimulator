// Server-side snowball gather, carry-count, pile depletion/regrowth, duel, relay & validation module (Lane S).
// Controlled by SNOW_ENABLED (default off). Zero disk storage, guests allowed, no free text.
// Hooks cleanly onto a live hub via hub.onJoin + hub.onTick without modifying server/core/*.
import { NEAR_MAX, NEAR_RADIUS, TICK_HZ } from '../../shared/protocol.js';
import { Bucket } from '../core/ratelimit.js';
import { bool } from '../core/config.js';
import {
  SNOW_LIMITS,
  SNOW_PILES,
  SNOW_TYPE_SET,
  evaluateSnowSeason,
  validSnowOpt,
  validSnowGather,
  validSnowDuel,
  validSnowThrow,
  validSnowHit,
  computeThrowOrigin,
  evalSnowArc,
  minDistToSnowArc,
  hitClaimLateS,
  solveBallisticThrow,
  round1,
} from './protocol.js';
import { GOLEM_PILE_STOCK_RADIUS } from '../../shared/golem.js';
import { SnowPerkSchemaError, openSnowPerkStore, validPerkPid } from './perk-store.js';

const WS_OPEN = 1;
// A target's positions are kept for the 400 ms a hit is matched against, and that much again before the earliest
// moment a late claim may name (maxHitLateS): one sample a tick.
const POS_KEEP_MS = SNOW_LIMITS.posHistoryMs + SNOW_LIMITS.maxHitLateS * 1000;
const POS_HIST_MAX = Math.ceil(POS_KEEP_MS * TICK_HZ / 1000) + 2;
const MAX_PENDING_BOT_THROWS = 32;
const MAX_PENDING_BOT_IMPACTS = 32;
const RELAY_SKIP_BYTES = 256 * 1024; // match hub snapSkipBytes so cosmetic snow relays never starve or kill slow readers
// Owner snow perks (docs/designs/owner-snow-perk.md): how often the server reads snow_perks for grants and revokes
// made by the admin tool while it runs.
export const PERK_POLL_MS = 2000;

export function isSnowEnabled(env = process.env) {
  return bool(env?.SNOW_ENABLED, false);
}

function hashStr(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// Deterministic [0, 1) draw from (seed, key) so each simulated player's session opt-in state is
// identical for every viewer and independent of entity id ranges.
function seededUnit(seed, key) {
  let h = (seed ^ 0x811c9dc5) >>> 0;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function isHiddenEntity(ent) {
  if (!ent) return true;
  if (ent.closing || ent.closed) return true;
  if (ent.phase !== 'live' || !ent.ready) return true;
  if (ent.hidden || ent.invisible || ent.meta?.hidden || ent.meta?.invisible) return true;
  return false;
}

function isActorRiding(actor) {
  if (!actor) return true;
  if (actor.meta?.broom) return true;
  if (actor.mode === 'bike' || actor.mode === 'horse' || actor.mode === 'broom') return true;
  const modeBits = (actor.entry?.state ?? 0) & 0x03;
  return modeBits === 2 || modeBits === 3;
}

function horizDistSq(a, b) {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz;
}

function isTeleportJump(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z) > SNOW_LIMITS.teleportJumpM
    || Math.abs(a.y - b.y) > SNOW_LIMITS.teleportJumpM;
}

function pushPosSample(hist, x, y, z, t) {
  if (hist.length > 0 && isTeleportJump({ x, y, z }, hist[hist.length - 1])) {
    hist.length = 0; // teleport wipes lag-comp history so old ghost positions cannot be hit
  }
  hist.push({ t, x, y, z });
  while (hist.length > POS_HIST_MAX) hist.shift();
}

function prunePosHist(hist, t) {
  const cutoff = t - POS_KEEP_MS;
  while (hist.length > 1 && hist[0].t < cutoff) hist.shift();
}

function duelPairKey(a, b) {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

export function attachSnow(hub, env = process.env, opts = {}) {
  if (!opts.force && !isSnowEnabled(env)) return null;

  const now = opts.now || (() => hub.now());
  const rand = opts.rand || Math.random;
  const botSeed = opts.botSeed ?? (env?.AMBIENT_SEED ? hashStr(String(env.AMBIENT_SEED)) : ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0));
  const botOptInShare = opts.botOptInShare ?? 0.65;
  const botThrowBackP = opts.botThrowBackP ?? 0.55;
  const botThrowCooldownMs = opts.botThrowCooldownMs ?? 4500;
  const botThrowDelayRange = opts.botThrowDelayRange || [1600, 3400];
  const botDuelThrowRange = opts.botDuelThrowRange || [3000, 4800]; // ms between a simulated duelist's throws
  // A simulated duelist is not a machine: its aim wanders this far (m, each way) around where its opponent stands, so
  // about two throws in three land on someone standing still (the hit radius is 1.6 m) and fewer on someone moving.
  const botDuelScatterM = opts.botDuelScatterM ?? 1.75;
  const botScatterM = opts.botScatterM ?? 0.85;
  const botInitiateP = opts.botInitiateP ?? 0.35;
  const botInitiateIntervalRange = opts.botInitiateIntervalRange || [16000, 36000];
  const botRestRange = opts.botRestRange || [26000, 54000];
  const botGatherMs = opts.botGatherMs ?? SNOW_LIMITS.gatherDurationMs;
  const seasonOverride = opts.seasonActive; // boolean | undefined (undefined => real Reno calendar / live weather)

  // Authoritative campus snow pile states (shared coordinates from SNOW_PILES)
  const piles = new Map();
  for (const spec of SNOW_PILES) {
    piles.set(spec.id, {
      id: spec.id,
      x: spec.x,
      z: spec.z,
      radius: spec.radius,
      stock: spec.maxStock,
      maxStock: spec.maxStock,
      nextRegrowAt: Infinity,
    });
  }

  const connStates = new Map(); // conn.id -> actor state
  const botStates = new Map();  // bot.id -> actor state (same rate/carry/gather/throw/opt-in shape as players)
  const pendingBotThrows = [];
  const pendingBotImpacts = [];
  const pendingDuels = new Map(); // pairKey -> { a, b, by, at }
  const activeDuels = new Map();  // pairKey -> { a, b, hitsA, hitsB, firstTo, endsAt }
  let optEpoch = 0;
  let closed = false;

  const stats = {
    gathersAccepted: 0,
    gathersDropped: 0,
    throwsAccepted: 0,
    throwsDropped: 0,
    hitsAccepted: 0,
    hitsDropped: 0,
    hitsLate: 0, // accepted for the moment a late claim named, not for its arrival
    optsChanged: 0,
    duelsStarted: 0,
    duelsEnded: 0,
    botGathers: 0,
    botThrows: 0,
    botHits: 0,
    relaysSent: 0,
    bytesRelayed: 0,
  };

  function isSeasonActive(t = now()) {
    if (typeof seasonOverride === 'boolean') return seasonOverride;
    const weatherCode = hub.ambient?.weather?.()?.code ?? opts.weatherCode?.() ?? null;
    const date = opts.date ? opts.date(t) : new Date(t);
    return evaluateSnowSeason({ date, weatherCode }).active;
  }

  function getConnState(conn) {
    return connStates.get(conn.id) || null;
  }

  // SNOW GOLEM (server/golem): while the Golem is active, the piles near it never run dry (a pile keeps at least one
  // snowball); the scoop still takes its full time, so the throw rhythm stays the same.
  function golemStocked(pile) {
    try {
      const g = hub.golem;
      if (!g || typeof g.isActive !== 'function' || !g.isActive()) return false;
      const spot = g.spot?.();
      if (!spot || !Number.isFinite(spot.x) || !Number.isFinite(spot.z)) return false;
      return Math.hypot(pile.x - spot.x, pile.z - spot.z) <= GOLEM_PILE_STOCK_RADIUS;
    } catch { return false; }
  }

  function syncPileRegrow(pile, t, relay = true) {
    let changed = false;
    while (pile.stock < pile.maxStock && t >= pile.nextRegrowAt) {
      pile.stock++;
      changed = true;
      pile.nextRegrowAt = pile.stock >= pile.maxStock
        ? Infinity
        : pile.nextRegrowAt + SNOW_LIMITS.pileRegrowMs;
    }
    if (changed && relay) {
      broadcastPileStock(pile, t);
    }
    return pile.stock;
  }

  function sendPileStockToConn(c, st, pile, respectBackpressure = true) {
    if (!c || c.closing || c.closed || c.ws?.readyState !== WS_OPEN) return false;
    if (respectBackpressure && c.ws.bufferedAmount > RELAY_SKIP_BYTES) return false;
    const obj = { t: 'snow_pile', pid: pile.id, stock: pile.stock };
    if (hub.send(c, obj)) {
      if (st) st.knownPiles.set(pile.id, pile.stock);
      stats.relaysSent++;
      stats.bytesRelayed += Buffer.byteLength(JSON.stringify(obj), 'utf8');
      return true;
    }
    return false;
  }

  function broadcastPileStock(pile, t) {
    const r2 = SNOW_LIMITS.relayRadius * SNOW_LIMITS.relayRadius;
    for (const c of hub.conns.values()) {
      if (isHiddenEntity(c) || c.ws?.readyState !== WS_OPEN) continue;
      const dx = c.pos.x - pile.x;
      const dz = c.pos.z - pile.z;
      if (dx * dx + dz * dz <= r2) {
        sendPileStockToConn(c, connStates.get(c.id), pile, true);
      }
    }
  }

  function ensureBotState(bot, t) {
    const existing = botStates.get(bot.id);
    if (existing && existing.bot === bot) return existing;
    const key = bot.pid ? String(bot.pid) : (bot.name ? String(bot.name) : `b:${bot.id}`);
    const optIn = seededUnit(botSeed, key) < botOptInShare;
    const initDelay = botInitiateIntervalRange[0]
      + rand() * (botInitiateIntervalRange[1] - botInitiateIntervalRange[0]);
    const bs = {
      id: bot.id,
      bot,
      optIn,
      optInEpoch: optIn ? 0 : Infinity,
      snowballs: 0,
      gather: null,         // { pid, startedAt, startPos }
      botGatherPlan: null,  // { pid, want, stepDoneAt, targetId }
      walkingToPile: null,  // { pid, targetId, since }
      boutThrowsLeft: 0,
      boutTargetId: null,
      duelUntil: 0,
      lastThrowAt: -Infinity,
      lastSeq: 0,
      throws: new Map(),    // seq -> { s, t0, epoch, o, v, used }
      throwBucket: new Bucket(SNOW_LIMITS.throwRate, SNOW_LIMITS.throwBurst, t),
      hitBucket: new Bucket(SNOW_LIMITS.hitRate, SNOW_LIMITS.hitBurst, t),
      gatherBucket: new Bucket(SNOW_LIMITS.gatherRate, SNOW_LIMITS.gatherBurst, t),
      knownPiles: new Map(), // pileId -> last stock synced to this client
      posHist: [],
      nextThrowAt: 0,
      nextInitiateAt: t + initDelay,
    };
    if (bot.pos && !isHiddenEntity(bot)) pushPosSample(bs.posHist, bot.pos.x, bot.pos.y, bot.pos.z, t);
    botStates.set(bot.id, bs);
    return bs;
  }

  function getActorState(ent, t) {
    if (!ent) return null;
    if (hub.conns.has(ent.id)) return connStates.get(ent.id) || null;
    if (hub.bots.has(ent.id)) return ensureBotState(ent, t);
    return null;
  }

  function makeConnState(conn, t) {
    // Connections default to opted-out and 0 snowballs until a snow-enabled client opts in and gathers.
    const st = {
      id: conn.id,
      conn,
      optIn: false,
      optInEpoch: Infinity,
      lastOptSeq: 0,
      snowballs: 0,
      gather: null,
      lastDuelAt: -Infinity,
      lastThrowAt: -Infinity,
      lastSeq: 0,
      throws: new Map(), // seq -> { s, t0, epoch, o, v, used }
      throwBucket: new Bucket(SNOW_LIMITS.throwRate, SNOW_LIMITS.throwBurst, t),
      hitBucket: new Bucket(SNOW_LIMITS.hitRate, SNOW_LIMITS.hitBurst, t),
      optBucket: new Bucket(SNOW_LIMITS.optRate, SNOW_LIMITS.optBurst, t),
      gatherBucket: new Bucket(SNOW_LIMITS.gatherRate, SNOW_LIMITS.gatherBurst, t),
      knownPiles: new Map(), // pileId -> last stock synced to this client
      posHist: [],
      infiniteSnow: false, // owner perk (snow_perks): the carry stays full; only a signed-in account's connection
      perkPid: null,       // the account pid the perk was last judged for (a change is a sign-in or a sign-out)
    };
    if (conn.ready && conn.pos) pushPosSample(st.posHist, conn.pos.x, conn.pos.y, conn.pos.z, t);
    connStates.set(conn.id, st);
    return st;
  }

  function clearPendingBotForTarget(targetId) {
    for (let i = pendingBotThrows.length - 1; i >= 0; i--) {
      if (pendingBotThrows[i].targetId === targetId) pendingBotThrows.splice(i, 1);
    }
    for (let i = pendingBotImpacts.length - 1; i >= 0; i--) {
      if (pendingBotImpacts[i].targetId === targetId) pendingBotImpacts.splice(i, 1);
    }
    for (const bs of botStates.values()) {
      if (bs.boutTargetId === targetId) {
        bs.boutTargetId = null;
        bs.duelUntil = 0;
      }
      if (bs.walkingToPile?.targetId === targetId) bs.walkingToPile.targetId = null;
      if (bs.botGatherPlan?.targetId === targetId) bs.botGatherPlan.targetId = null;
    }
  }

  function clearPendingBotByBot(botId) {
    for (let i = pendingBotThrows.length - 1; i >= 0; i--) {
      if (pendingBotThrows[i].botId === botId || pendingBotThrows[i].targetId === botId) {
        pendingBotThrows.splice(i, 1);
      }
    }
    for (let i = pendingBotImpacts.length - 1; i >= 0; i--) {
      if (pendingBotImpacts[i].botId === botId || pendingBotImpacts[i].targetId === botId) {
        pendingBotImpacts.splice(i, 1);
      }
    }
  }

  function cleanupConn(conn) {
    const st = connStates.get(conn.id);
    if (st && st.conn === conn) connStates.delete(conn.id);
    clearPendingBotForTarget(conn.id);
    endDuelsForActor(conn.id, 'left');
    for (const [k, d] of pendingDuels) {
      if (d.a === conn.id || d.b === conn.id) pendingDuels.delete(k);
    }
  }

  function sendToRecipients(recipients, obj) {
    if (!recipients.length) return 0;
    const len = Buffer.byteLength(JSON.stringify(obj), 'utf8');
    let sent = 0;
    for (let i = 0; i < recipients.length; i++) {
      const c = recipients[i];
      if (!c || c.closing || c.closed || c.ws?.readyState !== WS_OPEN) continue;
      if (c.ws.bufferedAmount > RELAY_SKIP_BYTES) continue;
      if (hub.send(c, obj)) {
        stats.relaysSent++;
        stats.bytesRelayed += len;
        sent++;
      }
    }
    return sent;
  }

  function sendCarry(conn, n, extra = null) {
    if (!conn || conn.closing || conn.closed || conn.ws?.readyState !== WS_OPEN) return false;
    let msg = extra ? { t: 'snow_carry', n, ...extra } : { t: 'snow_carry', n };
    // a perk holder's frames say so (`inf`); everyone else's are exactly as before
    if (!(extra && 'inf' in extra)) {
      const st = connStates.get(conn.id);
      if (st && st.conn === conn && st.infiniteSnow === true) msg = { ...msg, inf: true };
    }
    return hub.send(conn, msg);
  }

  // ---- Owner snow perks (snow_perks in year.sqlite; docs/designs/owner-snow-perk.md) ----
  // Only a real signed-in connection (hub.conns, an account pid) can hold one: never a guest, never a simulated player.
  // The perk changes the carry only: every throw, hit, duel and Golem gate stays exactly as it is.
  const perkPollMs = Number.isFinite(opts.perkPollMs) && opts.perkPollMs > 0 ? opts.perkPollMs : PERK_POLL_MS;
  const log = (ev, data) => { try { hub.log?.(ev, data); } catch { /* a log line never fails anything */ } };
  let perkStore = null;
  let perkStoreYear = null; // the year store perkStore was opened on
  let perkRefused = false;  // something else is stored under snow_* names: perks stay off, snow works as ever
  let perkPids = new Set(); // account pids holding infinite_snow (refreshed every perkPollMs)
  let perkPolledAt = -Infinity;
  let chatBound = null;
  let unChat = null;

  function ensurePerkStore() {
    if (closed) return null;
    if (opts.perkStore) return opts.perkStore;
    const ys = opts.yearStore || hub.year?.store;
    if (!ys?.db || typeof ys.tx !== 'function') return null;
    if (perkStore && perkStoreYear === ys) return perkStore;
    if (perkRefused) return null;
    try {
      perkStore = openSnowPerkStore({ yearStore: ys, now });
      perkStoreYear = ys;
      perkPolledAt = -Infinity; // read the rows at once
    } catch (e) {
      perkStore = null;
      if (e instanceof SnowPerkSchemaError) { perkRefused = true; log('snow_perk_off', { why: 'schema', err: String(e.message).slice(0, 200) }); }
      else log('snow_perk_err', { where: 'open', err: String(e?.message || e).slice(0, 160) });
    }
    return perkStore;
  }

  // Re-read the granted pids (a read that fails keeps the last list: a busy database never flips a perk).
  function refreshPerks(t) {
    const ps = ensurePerkStore();
    perkPolledAt = t;
    if (!ps) { perkPids = new Set(); return false; }
    try { perkPids = ps.allInfinitePids(); return true; } catch (e) { log('snow_perk_err', { where: 'poll', err: String(e?.message || e).slice(0, 160) }); return false; }
  }

  // The account pid of a live, real connection, or null (a guest, a closing socket, a simulated player).
  function accountPid(conn) {
    if (!conn || conn.closing || conn.closed || hub.conns.get(conn.id) !== conn) return null;
    const pid = conn.account?.pid;
    return validPerkPid(pid) ? pid : null;
  }

  // Bring one connection's perk in line with its account and the granted list, telling the client of any change.
  //   grant (off -> on): the carry is full (when snowball fights are on) and the client is told `inf: true`
  //   revoke, same account still signed in: the carry stays what it was (at most full) and now runs down
  //   sign-out, or another account without the perk: the carry is emptied (a guest never keeps an owner's snowballs)
  function syncPerk(st) {
    const c = st.conn;
    const pid = accountPid(c);
    const prevPid = st.perkPid;
    st.perkPid = pid;
    if (pid !== null && pid !== prevPid) {
      const ps = ensurePerkStore();
      if (ps) {
        try { if (ps.hasPerk(pid)) perkPids.add(pid); else perkPids.delete(pid); } catch (e) { log('snow_perk_err', { where: 'sync', err: String(e?.message || e).slice(0, 160) }); }
      }
    }
    const want = pid !== null && perkPids.has(pid);
    if (want === st.infiniteSnow) return;
    if (want) {
      st.infiniteSnow = true;
      if (st.optIn) { st.snowballs = SNOW_LIMITS.maxCarry; st.gather = null; }
      sendCarry(c, st.snowballs);
      tellDuelCarry(c.id, st.snowballs);
      return;
    }
    st.infiniteSnow = false;
    if (pid !== null && pid === prevPid) {
      st.snowballs = Math.max(0, Math.min(st.snowballs, SNOW_LIMITS.maxCarry));
      sendCarry(c, st.snowballs, { inf: false });
      return;
    }
    st.snowballs = 0;
    st.gather = null;
    sendCarry(c, 0, { inf: false });
    tellDuelCarry(c.id, 0);
  }

  function onChatEvent(ev, data) {
    if (closed || (ev !== 'auth' && ev !== 'sign_out')) return;
    const c = data?.conn;
    const st = c ? connStates.get(c.id) : null;
    if (!st || st.conn !== c) return;
    if (ev === 'auth') {
      // a sign-in is judged on the row now, not on the last poll
      const pid = accountPid(c);
      const ps = pid ? ensurePerkStore() : null;
      if (ps) {
        try { if (ps.hasPerk(pid)) perkPids.add(pid); else perkPids.delete(pid); } catch (e) { log('snow_perk_err', { where: 'auth', err: String(e?.message || e).slice(0, 160) }); }
      }
    }
    syncPerk(st);
  }

  function bindChat() {
    const ch = hub.chat;
    if (closed || !ch || typeof ch.onEvent !== 'function' || chatBound === ch) return;
    try { unChat?.(); } catch { /* ignore */ }
    unChat = null;
    try { unChat = ch.onEvent(onChatEvent); chatBound = ch; } catch (e) { log('snow_perk_err', { where: 'chat', err: String(e?.message || e).slice(0, 160) }); }
  }

  // server/index.js calls this right after bootYearEcon: the table exists from the start, and any connection that
  // joined before YEAR was there is brought in line.
  function initPerks() {
    if (closed) return false;
    bindChat();
    const ok = !!ensurePerkStore();
    refreshPerks(now());
    for (const st of connStates.values()) syncPerk(st);
    return ok;
  }

  // Authoritative per-recipient visibility check (anti-oracle guard for EVERY disclosed participant)
  function isEntityVisibleTo(viewer, subject, t, maxDist = NEAR_RADIUS) {
    if (!viewer || !subject) return false;
    if (isHiddenEntity(viewer) || isHiddenEntity(subject)) return false;
    if (hub.conns.has(viewer.id) && t - viewer.lastMsgAt > SNOW_LIMITS.targetStaleMs) return false;
    if (viewer === subject) return true;
    if (!viewer.known?.has(subject.id)) return false;
    if (hub.conns.has(subject.id) && t - subject.lastMsgAt > SNOW_LIMITS.targetStaleMs) return false;
    const d2 = horizDistSq(viewer.pos, subject.pos);
    const lim = Math.min(NEAR_RADIUS, maxDist);
    if (d2 > lim * lim) return false;
    if (hub.conns.size + hub.bots.size > NEAR_MAX) {
      let closerOrTied = 0;
      for (const c of hub.conns.values()) {
        if (c === viewer || c === subject || !c.ready || !c.pos) continue;
        if (horizDistSq(viewer.pos, c.pos) <= d2) {
          if (++closerOrTied >= NEAR_MAX) return false;
        }
      }
      for (const b of hub.bots.values()) {
        if (b === subject || !b.pos) continue;
        if (horizDistSq(viewer.pos, b.pos) <= d2) {
          if (++closerOrTied >= NEAR_MAX) return false;
        }
      }
    }
    return true;
  }

  function collectNearbyRecipients(center, disclosed, t, { skip = null, priority = [] } = {}) {
    const r2 = SNOW_LIMITS.relayRadius * SNOW_LIMITS.relayRadius;
    const canSeeAll = (c) => {
      for (let i = 0; i < disclosed.length; i++) {
        if (!isEntityVisibleTo(c, disclosed[i], t, NEAR_RADIUS)) return false;
      }
      return true;
    };

    const out = [];
    const seen = new Set();
    if (skip) seen.add(skip.id);

    for (const pc of priority) {
      if (!pc || seen.has(pc.id)) continue;
      if (isHiddenEntity(pc) || pc.ws?.readyState !== WS_OPEN) continue;
      if (canSeeAll(pc)) {
        seen.add(pc.id);
        out.push(pc);
      }
    }

    const cands = [];
    for (const c of hub.conns.values()) {
      if (seen.has(c.id) || isHiddenEntity(c) || c.ws?.readyState !== WS_OPEN) continue;
      const d2 = horizDistSq(c.pos, center);
      if (d2 > r2) continue;
      if (!canSeeAll(c)) continue;
      cands.push([c, d2]);
    }
    if (out.length + cands.length > SNOW_LIMITS.relayMax) {
      cands.sort((a, b) => a[1] - b[1]);
      cands.length = Math.max(0, SNOW_LIMITS.relayMax - out.length);
    }
    for (let i = 0; i < cands.length; i++) out.push(cands[i][0]);
    return out;
  }

  function isTargetOptedIn(targetId, t = now()) {
    const ent = hub.entity(targetId);
    const st = getActorState(ent, t);
    return !!st && st.optIn === true;
  }

  // `backMs` (a late claim, see submitHit): the same question for the moment `backMs` before `t`. Then the target's
  // position now does not count, and only the samples of the 400 ms up to that moment do (nothing after it): where
  // the target went since is no ground for a hit.
  function targetMatchesImpact(target, p, t, backMs = 0) {
    const r2Max = SNOW_LIMITS.hitRadiusH * SNOW_LIMITS.hitRadiusH;
    const check = (pos) => {
      const dx = p[0] - pos.x;
      const dz = p[2] - pos.z;
      if (dx * dx + dz * dz > r2Max) return false;
      const dy = p[1] - pos.y;
      return dy >= SNOW_LIMITS.hitMinDy && dy <= SNOW_LIMITS.hitMaxDy;
    };
    if (!(backMs > 0) && check(target.pos)) return true;

    const hist = hub.conns.has(target.id)
      ? connStates.get(target.id)?.posHist
      : botStates.get(target.id)?.posHist;
    if (!hist || !hist.length) return false;

    if (isTeleportJump(target.pos, hist[hist.length - 1])) {
      hist.length = 0;
      return false;
    }

    if (backMs > 0) {
      // The same scan as below, for the moment `at`: newest first, and it ends at a place more than a teleport away
      // from where the target was at `at` (a target that moved that far in under 0.4 s is not hit where it was).
      // Where it was at `at` lies between the sample before `at` and the one after (or the place now), so a sample
      // must be within the jump of both. (No neighbours in the list are a jump apart: pushPosSample empties it on
      // one; several fast steps in a row are what this guard is for.)
      const at = t - backMs;
      const from = at - SNOW_LIMITS.posHistoryMs;
      let after = target.pos;
      let before = null;
      for (let i = hist.length - 1; i >= 0; i--) {
        const h = hist[i];
        if (h.t > at) { after = h; continue; }
        if (h.t < from) break;
        if (!before) before = h;
        if (isTeleportJump(before, h) || isTeleportJump(after, h)) break;
        if (check(h)) return true;
      }
      return false;
    }
    const cutoff = t - SNOW_LIMITS.posHistoryMs;
    for (let i = hist.length - 1; i >= 0; i--) {
      const h = hist[i];
      if (h.t < cutoff) break;
      if (isTeleportJump(target.pos, h)) break;
      if (check(h)) return true;
    }
    return false;
  }

  // Opt-in / withdrawal handler: private self-acknowledgement ONLY.
  function onOpt(conn, msg, t) {
    const st = getConnState(conn);
    if (!st) return;
    const v = validSnowOpt(msg);
    if (!v) return;
    if (v.seq > 0 && v.seq < st.lastOptSeq) return;
    if (v.seq > 0) st.lastOptSeq = v.seq;

    if (v.on === false) {
      const changed = st.optIn !== false;
      st.optIn = false;
      st.optInEpoch = Infinity;
      st.gather = null;
      st.snowballs = 0;
      st.throws.clear();
      clearPendingBotForTarget(conn.id);
      endDuelsForActor(conn.id);
      if (changed) stats.optsChanged++;
      hub.send(conn, { t: 'snow_opt', id: conn.id, on: false, seq: st.lastOptSeq });
      sendCarry(conn, 0);
      return;
    }

    if (st.optIn === true) {
      hub.send(conn, { t: 'snow_opt', id: conn.id, on: true, seq: st.lastOptSeq });
      return;
    }
    if (!st.optBucket.take(t)) {
      hub.stats.rateDrops++;
      hub.send(conn, { t: 'snow_opt', id: conn.id, on: st.optIn, seq: st.lastOptSeq });
      return;
    }
    st.optIn = true;
    st.optInEpoch = ++optEpoch;
    stats.optsChanged++;
    hub.send(conn, { t: 'snow_opt', id: conn.id, on: true, seq: st.lastOptSeq });
    if (st.infiniteSnow) {
      st.snowballs = SNOW_LIMITS.maxCarry;
      sendCarry(conn, st.snowballs);
    }
  }

  // Unified gather validation & relay path shared by both real players and simulated ambient players.
  function submitGather(actor, st, rawMsg, t) {
    const isHuman = hub.conns.has(actor.id);
    const v = validSnowGather(rawMsg);
    if (!v || !st || !st.optIn || isHiddenEntity(actor) || isActorRiding(actor) || !isSeasonActive(t)) {
      if (v?.op !== 'cancel') stats.gathersDropped++;
      if (st) st.gather = null;
      if (isHuman && st && v?.op === 'done') {
        sendCarry(actor, st.snowballs, { gather: false, pid: v.pid });
      }
      return false;
    }

    const pile = piles.get(v.pid);
    if (!pile) {
      stats.gathersDropped++;
      if (isHuman && st && v.op === 'done') {
        sendCarry(actor, st.snowballs, { gather: false, pid: v.pid });
      }
      return false;
    }
    syncPileRegrow(pile, t, true);
    if (pile.stock < 1 && golemStocked(pile)) { pile.stock = 1; broadcastPileStock(pile, t); }

    if (v.op === 'cancel') {
      const wasActive = !!st.gather;
      st.gather = null;
      if (wasActive) {
        const near = collectNearbyRecipients(actor.pos, [actor], t, { skip: isHuman ? actor : null });
        sendToRecipients(near, { t: 'snow_gather', id: actor.id, op: 'cancel', pid: pile.id });
      }
      return true;
    }

    const maxReach = SNOW_LIMITS.gatherRadius + SNOW_LIMITS.gatherSlackH;
    const distToPile = Math.hypot(actor.pos.x - pile.x, actor.pos.z - pile.z);

    if (v.op === 'start') {
      if (distToPile > maxReach || pile.stock < 1 || st.snowballs >= SNOW_LIMITS.maxCarry) {
        stats.gathersDropped++;
        if (isHuman) {
          sendPileStockToConn(actor, st, pile, false);
          sendCarry(actor, st.snowballs);
        }
        return false;
      }
      if (!st.gatherBucket.take(t)) {
        if (isHuman) hub.stats.rateDrops++;
        stats.gathersDropped++;
        return false;
      }
      st.gather = {
        pid: pile.id,
        startedAt: t,
        startPos: { x: actor.pos.x, z: actor.pos.z },
      };
      const near = collectNearbyRecipients(actor.pos, [actor], t, { skip: isHuman ? actor : null });
      sendToRecipients(near, { t: 'snow_gather', id: actor.id, op: 'start', pid: pile.id });
      return true;
    }

    // v.op === 'done'
    const g = st.gather;
    st.gather = null;
    if (!g || g.pid !== pile.id) {
      stats.gathersDropped++;
      if (isHuman) sendCarry(actor, st.snowballs, { gather: false, pid: pile.id, stock: pile.stock });
      return false;
    }
    const elapsed = t - g.startedAt;
    if (elapsed < SNOW_LIMITS.minGatherMs || elapsed > SNOW_LIMITS.gatherTimeoutMs) {
      stats.gathersDropped++;
      if (isHuman) sendCarry(actor, st.snowballs, { gather: false, pid: pile.id, stock: pile.stock });
      return false;
    }
    const drift = Math.hypot(actor.pos.x - g.startPos.x, actor.pos.z - g.startPos.z);
    if (distToPile > maxReach || drift > SNOW_LIMITS.gatherMaxDriftM) {
      stats.gathersDropped++;
      if (isHuman) sendCarry(actor, st.snowballs, { gather: false, pid: pile.id, stock: pile.stock });
      return false;
    }
    if (pile.stock < 1 || st.snowballs >= SNOW_LIMITS.maxCarry) {
      stats.gathersDropped++;
      if (isHuman) {
        sendPileStockToConn(actor, st, pile, false);
        sendCarry(actor, st.snowballs, { gather: false, pid: pile.id, stock: pile.stock });
      }
      return false;
    }

    pile.stock--;
    if (pile.stock < 1 && golemStocked(pile)) pile.stock = 1;
    if (pile.stock < pile.maxStock && pile.nextRegrowAt === Infinity) pile.nextRegrowAt = t + SNOW_LIMITS.pileRegrowMs;
    st.snowballs = Math.min(SNOW_LIMITS.maxCarry, st.snowballs + 1);
    tellDuelCarry(actor.id, st.snowballs);
    stats.gathersAccepted++;
    if (!isHuman) stats.botGathers++;

    // Broadcast updated pile stock first, then send identifiable gather confirmation with fresh stock
    broadcastPileStock(pile, t);
    if (isHuman) {
      if (sendCarry(actor, st.snowballs, { gather: true, pid: pile.id, stock: pile.stock })) {
        st.knownPiles.set(pile.id, pile.stock);
      }
    }
    const near = collectNearbyRecipients(actor.pos, [actor], t, { skip: isHuman ? actor : null });
    sendToRecipients(near, { t: 'snow_gather', id: actor.id, op: 'done', pid: pile.id });
    return true;
  }

  function clearDuelBotTargeting(botId, oppId) {
    const bs = botStates.get(botId);
    if (bs && bs.boutTargetId === oppId) {
      bs.boutTargetId = null;
      bs.boutThrowsLeft = 0;
      bs.duelUntil = 0;
      if (bs.walkingToPile?.targetId === oppId) bs.walkingToPile.targetId = null;
      if (bs.botGatherPlan?.targetId === oppId) bs.botGatherPlan.targetId = null;
    }
    for (let i = pendingBotThrows.length - 1; i >= 0; i--) {
      if (pendingBotThrows[i].botId === botId && pendingBotThrows[i].targetId === oppId) {
        pendingBotThrows.splice(i, 1);
      }
    }
  }

  // ---- Duels: one fight, run here. The server starts it, counts it and ends it; both sides read the same frames. ----
  //   server -> each real duelist: { t: 'snow_duel', ev: 'start', opp, firstTo, ms, go, n }   (go: ms of start count)
  //     (+ inv: the id of the accepted invite, when the duel was started from one)
  //     (+ id: this duel's number; a client's `end` may carry it back)
  //                                { t: 'snow_duel', ev: 'score', opp, me, them, left }       (left: ms on the clock)
  //                                { t: 'snow_duel', ev: 'end', opp, me, them, result, reason }
  //                                { t: 'snow_duel', ev: 'carry', opp, me, them, n }          (n: snowballs `opp` holds now)
  //   result: 'win' | 'lose' | 'tie' | 'left' (the other side left) | 'quit' (you left) | 'ended'
  //   reason: 'score' | 'time' | 'left' | 'quit' | 'off'
  // A `carry` frame follows the start frame (the opponent's first count) and then each time the opponent packs or
  // throws one, so the duel panel can show what the other side holds.
  // The frames are the same whether the other side is a person or a simulated player.

  function duelOf(actorId) {
    for (const d of activeDuels.values()) if (d.a === actorId || d.b === actorId) return d;
    return null;
  }

  function sendDuelFrame(d, id, frame) {
    const c = hub.conns.get(id);
    if (!c || c.closing || c.closed || c.ws?.readyState !== WS_OPEN) return false;
    const mine = id === d.a ? d.hitsA : d.hitsB;
    const theirs = id === d.a ? d.hitsB : d.hitsA;
    return hub.send(c, { t: 'snow_duel', opp: id === d.a ? d.b : d.a, me: mine, them: theirs, ...frame });
  }

  // The other duelist is told how many snowballs this one holds now (nobody outside the duel is).
  // Not once time is up (the tick that ends the duel may not have run yet), and not to a duelist who is hidden now
  // (the next tick ends that duel): nothing is told in a duel that is over in all but name.
  function tellDuelCarry(actorId, n) {
    const d = duelOf(actorId);
    if (!d || now() >= d.endsAt) return;
    const otherId = d.a === actorId ? d.b : d.a;
    if (isHiddenEntity(hub.entity(otherId))) return;
    sendDuelFrame(d, otherId, { ev: 'carry', n });
  }

  // A simulated duelist stops fighting and goes back to its day.
  function releaseDuelBot(d, botId, oppId) {
    clearDuelBotTargeting(botId, oppId);
    const bs = botStates.get(botId);
    if (bs && bs.duel === d) {
      bs.duel = null;
      bs.duelPile = null;
      if (bs.duelOptIn) { bs.duelOptIn = false; bs.optIn = false; bs.optInEpoch = Infinity; bs.snowballs = 0; }
      if (bs.duelCtl) { bs.duelCtl.over = true; bs.duelCtl = null; }
    }
    const bot = hub.bots.get(botId);
    if (bot) { try { hub.sim?.disengage?.(bot); } catch { /* the simulation is optional */ } }
  }

  // The one place a duel ends. `by`: who left or quit (reasons 'left' and 'quit').
  function finishDuel(d, reason, by = null) {
    const key = duelPairKey(d.a, d.b);
    if (activeDuels.get(key) !== d) return false;
    activeDuels.delete(key);
    stats.duelsEnded++;
    for (const id of [d.a, d.b]) {
      const mine = id === d.a ? d.hitsA : d.hitsB;
      const theirs = id === d.a ? d.hitsB : d.hitsA;
      let result = 'ended';
      if (reason === 'score' || reason === 'time') result = mine > theirs ? 'win' : mine < theirs ? 'lose' : 'tie';
      else if (reason === 'left' || reason === 'quit') result = by === id ? 'quit' : 'left';
      sendDuelFrame(d, id, { ev: 'end', result, reason });
    }
    if (hub.bots.has(d.a)) releaseDuelBot(d, d.a, d.b);
    if (hub.bots.has(d.b)) releaseDuelBot(d, d.b, d.a);
    return true;
  }

  function endDuel(idA, idB, reason = 'ended', by = null) {
    if (idA == null || idB == null || idA === idB) return false;
    const d = activeDuels.get(duelPairKey(idA, idB));
    return d ? finishDuel(d, reason, by) : false;
  }

  function endDuelsForActor(actorId, reason = 'left') {
    for (const d of [...activeDuels.values()]) {
      if (d.a === actorId || d.b === actorId) finishDuel(d, reason, actorId);
    }
  }

  // Why these two cannot duel now, or '' when they can: 'off' (no snow season), 'gone', 'self' (the first is not
  // ready: snowball fights off, riding, flying, hidden, already in a duel), 'other' (the second is not).
  // A simulated player's own "snowball fights" setting does not matter here: one that accepts an invite plays that duel.
  function canDuel(idA, idB, t = now()) {
    if (closed || idA === idB) return 'gone';
    if (!isSeasonActive(t)) return 'off';
    const sides = [[idA, 'self'], [idB, 'other']];
    for (const [id, why] of sides) {
      const ent = hub.entity(id);
      if (!ent) return why === 'self' ? 'self' : 'gone';
      if (isHiddenEntity(ent) || isActorRiding(ent)) return why;
      const st = getActorState(ent, t);
      if (!st) return why;
      if (hub.conns.has(id) && !st.optIn) return why;
      if (duelOf(id)) return why;
      // in a duel with a campus character (a fight only that client and the server's grant know of): busy too, until
      // the client says it is over or its length has passed
      if (hub.conns.has(id) && t < (st.soloUntil || 0)) return why;
      // a simulated player in the middle of something that must finish (a hunt find it was sent to, logging off)
      if (hub.bots.has(id) && hub.sim?.canEngage && !hub.sim.canEngage(ent)) return why;
    }
    return '';
  }

  // Where a simulated duelist goes next: to a drift when empty, otherwise a few steps around its opponent.
  function duelBotControl(d, botId, oppId) {
    const ctl = {
      until: d.endsAt,
      over: false,
      face() {
        const opp = hub.entity(oppId);
        return opp ? { x: opp.pos.x, z: opp.pos.z } : null;
      },
      spot(bot, t) {
        const bs = botStates.get(botId);
        const opp = hub.entity(oppId);
        if (!bs || !opp || bs.botGatherPlan) return null; // packing: stand
        if (bs.snowballs < 1) {
          const pile = findNearestAvailablePile(bot.pos, 45, t);
          if (!pile) return null;
          const ang = Math.atan2(bot.pos.z - pile.z, bot.pos.x - pile.x);
          const r = pile.radius + 0.9;
          bs.duelPile = pile;
          return { x: pile.x + Math.cos(ang) * r, z: pile.z + Math.sin(ang) * r, run: true };
        }
        bs.duelPile = null;
        // keep 8 to 14 m from the opponent and sidestep: a moving thrower is harder to hit than a standing one
        const dx = bot.pos.x - opp.pos.x, dz = bot.pos.z - opp.pos.z;
        const dist = Math.hypot(dx, dz) || 1;
        const base = Math.atan2(dz, dx);
        const want = 8 + rand() * 6;
        const turn = (rand() < 0.5 ? -1 : 1) * (0.25 + rand() * 0.55);
        return { x: opp.pos.x + Math.cos(base + turn) * want, z: opp.pos.z + Math.sin(base + turn) * want, run: dist > 18 };
      },
      arrived(bot, t) {
        const bs = botStates.get(botId);
        const pile = bs?.duelPile;
        if (!bs || !pile) return;
        bs.duelPile = null;
        if (bs.snowballs < 1 && Math.hypot(bot.pos.x - pile.x, bot.pos.z - pile.z) <= SNOW_LIMITS.gatherRadius) {
          beginBotGatherAtPile(bot, bs, pile, t, oppId);
        }
      },
    };
    return ctl;
  }

  // Authoritative duel starter (called by server/mmo on an accepted invite, or on mutual snow_duel confirmation).
  let duelSeq = 0;
  function startDuel(idA, idB, {
    snowballs = SNOW_LIMITS.duelStartSnowballs,
    firstTo = SNOW_LIMITS.duelFirstTo,
    seconds = SNOW_LIMITS.duelSeconds,
    countdownMs = SNOW_LIMITS.duelCountdownMs,
    inv = null, // the invite this duel comes from (server/mmo): sent with the start frame, so a client can tell
                // which of its invites a start belongs to (one it cancelled meanwhile is left at once)
  } = {}) {
    if (closed || idA === idB) return false;
    if (typeof snowballs !== 'number' || !Number.isFinite(snowballs)) return false;
    if (typeof firstTo !== 'number' || !Number.isFinite(firstTo) || firstTo < 1) return false;
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 5) return false;
    if (typeof countdownMs !== 'number' || !Number.isFinite(countdownMs) || countdownMs < 0) return false;
    const t = now();
    if (canDuel(idA, idB, t) !== '') return false;
    const entA = hub.entity(idA);
    const entB = hub.entity(idB);
    const stA = getActorState(entA, t);
    const stB = getActorState(entB, t);

    const grant = Math.max(0, Math.min(SNOW_LIMITS.maxCarry, Math.round(snowballs)));
    const targetHits = Math.max(1, Math.min(10, Math.round(firstTo)));
    const durMs = Math.max(5_000, Math.min(300_000, Math.round(seconds * 1000)));
    const go = Math.max(0, Math.min(10_000, Math.round(countdownMs)));
    const d = {
      id: (duelSeq = (duelSeq % 0x7fffffff) + 1), // names this duel in its frames; an `end` may name the duel it means
      a: idA,
      b: idB,
      hitsA: 0,
      hitsB: 0,
      firstTo: targetHits,
      startsAt: t + go,
      endsAt: t + go + durMs,
    };
    // A simulated duelist is handed to the ambient simulation first: if it cannot take it (it refuses what
    // canEngage did not foresee), nothing has been changed yet and the duel does not start.
    const controls = new Map();
    if (hub.sim?.engage) {
      for (const [ent, oppId] of [[entA, idB], [entB, idA]]) {
        if (!hub.bots.has(ent.id)) continue;
        const ctl = duelBotControl(d, ent.id, oppId);
        let ok = false;
        try { ok = hub.sim.engage(ent, ctl) === true; } catch { ok = false; }
        if (!ok) {
          for (const [otherId, c] of controls) { c.over = true; const ob = hub.bots.get(otherId); if (ob) { try { hub.sim.disengage?.(ob); } catch { /* ignore */ } } }
          return false;
        }
        controls.set(ent.id, ctl);
      }
    }
    for (const [ent, st, oppId] of [[entA, stA, idB], [entB, stB, idA]]) {
      if (hub.bots.has(ent.id) && !st.optIn) {
        // a simulated player that keeps out of the campus fight plays the duel it accepted, and only that
        st.optIn = true;
        st.optInEpoch = ++optEpoch;
        st.duelOptIn = true;
      }
      st.snowballs = st.infiniteSnow ? SNOW_LIMITS.maxCarry : grant; // an owner perk keeps its full carry
      st.gather = null;
      // (a duel does not join anyone in to the free fight: the opponent targets them by the duel itself, other
      // simulated players leave duelists alone, and afterwards only a ball they threw makes them fair game)
      if (hub.bots.has(ent.id)) {
        st.botGatherPlan = null;
        st.walkingToPile = null;
        st.duel = d;
        st.boutTargetId = oppId;
        st.boutThrowsLeft = Math.max(grant, targetHits);
        st.duelUntil = d.endsAt;
        st.nextThrowAt = d.startsAt + 1500 + rand() * 1500; // a moment after go, like a person
        st.duelCtl = controls.get(ent.id) || null;
      }
    }
    stats.duelsStarted++;
    activeDuels.set(duelPairKey(idA, idB), d);

    if (hub.conns.has(idA)) sendCarry(entA, stA.snowballs);
    if (hub.conns.has(idB)) sendCarry(entB, stB.snowballs);
    const invId = typeof inv === 'string' && inv.length > 0 && inv.length <= 32 ? inv : null;
    for (const id of [idA, idB]) sendDuelFrame(d, id, { ev: 'start', id: d.id, firstTo: targetHits, ms: durMs, go, n: id === idA ? stA.snowballs : stB.snowballs, ...(invId ? { inv: invId } : {}) });
    tellDuelCarry(idA, stA.snowballs);
    tellDuelCarry(idB, stB.snowballs);
    return true;
  }

  function onDuel(conn, msg, t) {
    const st = getConnState(conn);
    const v = validSnowDuel(msg);
    if (!v || !st || isHiddenEntity(conn)) return;

    // A duel with a campus character (a person that exists only in the client): the server gives the start
    // snowballs, never takes any away, and for its length simulated players do not open on this player.
    if (v.op === 'solo') {
      if (!st.optIn || !isSeasonActive(t) || isActorRiding(conn) || duelOf(conn.id)) { sendCarry(conn, st.snowballs, { duel: false }); return; }
      if (t - (st.lastSoloAt ?? -Infinity) < SNOW_LIMITS.soloDuelCooldownMs) { sendCarry(conn, st.snowballs, { duel: false }); return; }
      st.lastSoloAt = t;
      st.soloUntil = t + SNOW_LIMITS.soloDuelMs;
      st.gather = null;
      st.snowballs = st.infiniteSnow ? SNOW_LIMITS.maxCarry : Math.max(st.snowballs, SNOW_LIMITS.duelStartSnowballs);
      sendCarry(conn, st.snowballs, { duel: true });
      return;
    }
    if (v.opp === conn.id) return;

    // Leaving a duel ends it for both sides (each is told; a simulated opponent goes back to its day).
    if (v.op === 'end') {
      if (v.opp === null) { st.soloUntil = 0; return; }
      // a leave that names its duel ends that duel only: one that arrives after that duel is over and a new one with
      // the same opponent has begun (it waited in a full socket) must not end the new one
      if (v.id !== undefined) { const cur = duelOf(conn.id); if (!cur || cur.id !== v.id) return; }
      // A leave without a number comes from a client opened before duels had one. That client runs its own clock
      // without the start count and sends `end` when it runs out, a start count before the server's clock does:
      // that close to the end it is the clock, not a player leaving (the lead wins, equal is a tie).
      else {
        const cur = duelOf(conn.id);
        if (cur && (cur.a === v.opp || cur.b === v.opp) && t >= cur.endsAt - (SNOW_LIMITS.duelCountdownMs + 1500)) { finishDuel(cur, 'time'); return; }
      }
      endDuel(conn.id, v.opp, 'quit', conn.id);
      pendingDuels.delete(duelPairKey(conn.id, v.opp));
      return;
    }

    if (!st.optIn || !isSeasonActive(t)) return;
    if (t - st.lastDuelAt < SNOW_LIMITS.duelCooldownMs) return;

    const target = hub.entity(v.opp);
    if (!target || !isTargetOptedIn(v.opp, t)) return;
    if (!isEntityVisibleTo(conn, target, t, SNOW_LIMITS.duelMaxDist)) return;

    // Uniform mutual-confirmation rule for BOTH real players and ambient bots:
    // never unilaterally grant carry or distinguish bots from humans on raw snow_duel frames.
    // Accepted MMO invites (human or ambient) invoke hub.snow.startDuel(a, b, opts) directly.
    if (hub.conns.has(v.opp)) {
      const targetSt = connStates.get(v.opp);
      if (!targetSt || t - targetSt.lastDuelAt < SNOW_LIMITS.duelCooldownMs) return;
      if (!isEntityVisibleTo(target, conn, t, SNOW_LIMITS.duelMaxDist)) return;
      const key = duelPairKey(conn.id, v.opp);
      const existing = pendingDuels.get(key);
      if (existing && existing.by === v.opp && t - existing.at <= SNOW_LIMITS.duelPendingTtlMs) {
        pendingDuels.delete(key);
        if (startDuel(conn.id, v.opp, { snowballs: SNOW_LIMITS.duelStartSnowballs })) {
          st.lastDuelAt = t;
          targetSt.lastDuelAt = t;
        }
      } else {
        pendingDuels.set(key, { a: conn.id, b: v.opp, by: conn.id, at: t });
      }
    } else if (hub.bots.has(v.opp)) {
      const key = duelPairKey(conn.id, v.opp);
      pendingDuels.set(key, { a: conn.id, b: v.opp, by: conn.id, at: t });
    }
  }

  // Unified throw validation & relay path shared by both real players and simulated ambient players.
  function submitThrow(actor, st, rawMsg, t) {
    const isHuman = hub.conns.has(actor.id);
    if (!st || !st.optIn || isHiddenEntity(actor) || actor.meta?.broom || !isSeasonActive(t)) {
      stats.throwsDropped++;
      return null;
    }
    if (!Number.isFinite(st.snowballs) || st.snowballs < 1) {
      stats.throwsDropped++;
      if (isHuman) sendCarry(actor, Number.isFinite(st.snowballs) ? st.snowballs : 0);
      return null;
    }
    if (t - st.lastThrowAt < SNOW_LIMITS.cooldownMs || !st.throwBucket.take(t)) {
      if (isHuman) hub.stats.rateDrops++;
      stats.throwsDropped++;
      return null;
    }
    const v = validSnowThrow(rawMsg);
    if (!v || v.s <= st.lastSeq) {
      stats.throwsDropped++;
      return null;
    }
    const [ox, oy, oz] = v.o;
    const dh = Math.hypot(ox - actor.pos.x, oz - actor.pos.z);
    const dv = Math.abs(oy - (actor.pos.y + SNOW_LIMITS.shoulderHeight));
    if (dh > SNOW_LIMITS.originSlackH || dv > SNOW_LIMITS.originSlackV) {
      stats.throwsDropped++;
      return null;
    }

    st.gather = null;
    st.snowballs = st.infiniteSnow ? SNOW_LIMITS.maxCarry : Math.max(0, st.snowballs - 1);
    tellDuelCarry(actor.id, st.snowballs);
    st.lastThrowAt = t;
    st.lastSeq = v.s;
    if (isHuman) st.engagedUntil = Math.max(st.engagedUntil || 0, t + SNOW_LIMITS.engageWindowMs);
    for (const [seq, th] of st.throws) {
      if (t - th.t0 > SNOW_LIMITS.throwTtlMs || th.used) st.throws.delete(seq);
    }
    while (st.throws.size >= SNOW_LIMITS.maxActivePerConn) {
      const oldest = st.throws.keys().next().value;
      st.throws.delete(oldest);
    }
    const th = {
      s: v.s,
      t0: t,
      epoch: optEpoch,
      o: [ox, oy, oz],
      v: [v.v[0], v.v[1], v.v[2]],
      used: false,
    };
    st.throws.set(v.s, th);
    stats.throwsAccepted++;
    if (!isHuman) stats.botThrows++;

    if (isHuman) sendCarry(actor, st.snowballs);

    const near = collectNearbyRecipients(actor.pos, [actor], t, {
      skip: isHuman ? actor : null,
    });
    sendToRecipients(near, {
      t: 'snow_throw',
      id: actor.id,
      s: v.s,
      o: [round1(ox), round1(oy), round1(oz)],
      v: [round1(v.v[0]), round1(v.v[1]), round1(v.v[2])],
    });
    return th;
  }

  // Unified hit validation & relay path shared by both real players and simulated ambient players.
  function submitHit(actor, st, rawMsg, t) {
    const isHuman = hub.conns.has(actor.id);
    if (!st || !st.optIn || isHiddenEntity(actor)) {
      stats.hitsDropped++;
      return false;
    }
    if (!st.hitBucket.take(t)) {
      if (isHuman) hub.stats.rateDrops++;
      stats.hitsDropped++;
      return false;
    }
    const v = validSnowHit(rawMsg);
    if (!v) {
      stats.hitsDropped++;
      return false;
    }
    // Consume referenced throw immediately (pass or fail) so one throw cannot probe multiple targets
    const th = st.throws.get(v.s);
    if (!th || th.used) {
      stats.hitsDropped++;
      return false;
    }
    th.used = true;
    st.throws.delete(v.s);

    if (v.tid === actor.id) {
      stats.hitsDropped++;
      return false;
    }

    const dtS = (t - th.t0) / 1000;
    if (dtS < SNOW_LIMITS.minFlightS || dtS > SNOW_LIMITS.maxFlightS) {
      stats.hitsDropped++;
      return false;
    }

    const rangeH = Math.hypot(v.p[0] - th.o[0], v.p[2] - th.o[2]);
    if (rangeH > SNOW_LIMITS.maxRange) {
      stats.hitsDropped++;
      return false;
    }

    // Was the ball near the claimed point `flownS` after the throw (give or take the lag windows)?
    const onArc = (flownS) => {
      const tLo = Math.max(0.02, flownS - SNOW_LIMITS.lagCompEarlyS);
      const tHi = Math.min(SNOW_LIMITS.maxFlightS, flownS + SNOW_LIMITS.lagCompLateS);
      return minDistToSnowArc(th.o, th.v, v.p, tLo, tHi, SNOW_LIMITS.gravity) <= SNOW_LIMITS.trajTol;
    };
    // The claim is checked at the time it arrives. A client that draws a frame every 0.3 s or slower sees the hit up
    // to a frame after it happened, and that claim arrives outside the lag window (issue #155). So a claim may say
    // how long its ball had flown (`f`), and when the check at the arrival fails it is made once more for the moment
    // the claim names: the same arc test and the same target test, as if the claim had arrived then (`lateS`
    // earlier, never more than maxHitLateS, never before the server's own count of the flight allows). Nothing is
    // accepted that would not have been accepted from a client that claimed at that moment; whatever is asked about
    // now (the target takes part, is in sight, the duel runs) is still asked about now.
    const arcNow = onArc(dtS);
    const lateS = hitClaimLateS(v.f, dtS);
    const arcThen = lateS !== null && onArc(dtS - lateS);
    if (!arcNow && !arcThen) {
      stats.hitsDropped++;
      return false;
    }

    const target = hub.entity(v.tid);
    if (!target || !isTargetOptedIn(v.tid, t)) {
      stats.hitsDropped++;
      return false;
    }
    const targetSt = getActorState(target, t);
    if (targetSt && th.epoch < targetSt.optInEpoch) {
      stats.hitsDropped++;
      return false;
    }

    // Visibility check between actor and target
    if (isHuman) {
      if (!isEntityVisibleTo(actor, target, t, SNOW_LIMITS.maxRange + 12)) {
        stats.hitsDropped++;
        return false;
      }
    } else {
      if (isHiddenEntity(target)) {
        stats.hitsDropped++;
        return false;
      }
      if (hub.conns.has(target.id)) {
        if (!isEntityVisibleTo(target, actor, t, SNOW_LIMITS.maxRange + 12)) {
          stats.hitsDropped++;
          return false;
        }
      } else {
        const lim = SNOW_LIMITS.maxRange + 12;
        if (horizDistSq(actor.pos, target.pos) > lim * lim) {
          stats.hitsDropped++;
          return false;
        }
      }
    }

    // when the ball met the target: now, or the moment a late claim names
    let hitAt = t;
    if (!(arcNow && targetMatchesImpact(target, v.p, t))) {
      if (!(arcThen && targetMatchesImpact(target, v.p, t, lateS * 1000))) {
        stats.hitsDropped++;
        return false;
      }
      hitAt = t - lateS * 1000;
      stats.hitsLate++;
    }

    stats.hitsAccepted++;
    if (!isHuman) stats.botHits++;
    const impact = { x: v.p[0], z: v.p[2] };
    const priority = [];
    if (isHuman) priority.push(actor);
    if (hub.conns.has(v.tid)) priority.push(target);
    const recipients = collectNearbyRecipients(impact, [actor, target], t, { priority });
    sendToRecipients(recipients, {
      t: 'snow_hit',
      from: actor.id,
      tid: v.tid,
      s: v.s,
      p: [round1(v.p[0]), round1(v.p[1]), round1(v.p[2])],
    });

    let duelEndedOnHit = false;
    const duelKey = duelPairKey(actor.id, v.tid);
    let activeDuel = activeDuels.get(duelKey);
    // time was up before this hit arrived (the tick that ends the duel has not run yet): the duel ends on the
    // score as it stood; a late hit decides nothing
    if (activeDuel && t >= activeDuel.endsAt) { finishDuel(activeDuel, 'time'); activeDuel = null; duelEndedOnHit = true; }
    // (a late claim's ball must have landed after the start count too, not only its claim)
    if (activeDuel && hitAt >= activeDuel.startsAt) {
      if (actor.id === activeDuel.a) activeDuel.hitsA++;
      else if (actor.id === activeDuel.b) activeDuel.hitsB++;
      if (activeDuel.hitsA >= activeDuel.firstTo || activeDuel.hitsB >= activeDuel.firstTo) {
        finishDuel(activeDuel, 'score');
        duelEndedOnHit = true;
      } else {
        const left = Math.max(0, activeDuel.endsAt - t);
        sendDuelFrame(activeDuel, activeDuel.a, { ev: 'score', left });
        sendDuelFrame(activeDuel, activeDuel.b, { ev: 'score', left });
      }
    }

    // a simulated duelist already throws at its opponent at its own pace: a hit from that opponent adds no extra throw
    if (hub.isAmbient(v.tid) && !duelEndedOnHit && !activeDuel) {
      onBotGotHit(target, actor, t);
    }
    return true;
  }

  function onGather(conn, msg, t) {
    submitGather(conn, getConnState(conn), msg, t);
  }

  function onThrow(conn, msg, t) {
    submitThrow(conn, getConnState(conn), msg, t);
  }

  function onHit(conn, msg, t) {
    submitHit(conn, getConnState(conn), msg, t);
  }

  // ---- Simulated bots play by the exact same rules: walk to a pile, gather, throw at a human pace, stop ----

  function findNearestAvailablePile(pos, maxDist, t) {
    let best = null;
    let bestD = maxDist;
    for (const pile of piles.values()) {
      syncPileRegrow(pile, t, false);
      if (pile.stock < 1) continue;
      const d = Math.hypot(pile.x - pos.x, pile.z - pos.z);
      if (d <= bestD) {
        bestD = d;
        best = pile;
      }
    }
    return best;
  }

  function beginBotGatherAtPile(bot, bs, pile, t, targetId = null) {
    if (!bot || !bs || !pile || bs.snowballs >= SNOW_LIMITS.maxCarry) return false;
    const want = Math.min(SNOW_LIMITS.maxCarry, bs.snowballs + 1 + Math.floor(rand() * 2));
    if (!submitGather(bot, bs, { t: 'snow_gather', op: 'start', pid: pile.id }, t)) return false;
    bs.walkingToPile = null;
    bs.botGatherPlan = {
      pid: pile.id,
      want,
      stepDoneAt: t + Math.max(SNOW_LIMITS.minGatherMs + 100, botGatherMs),
      targetId,
    };
    return true;
  }

  function sendBotToGather(bot, bs, t, targetId = null) {
    if (isActorRiding(bot) || isHiddenEntity(bot) || !bs.optIn || !isSeasonActive(t)) return false;
    if (bs.botGatherPlan || bs.walkingToPile) return false;
    if (bs.snowballs >= SNOW_LIMITS.maxCarry) return false;

    const pile = findNearestAvailablePile(bot.pos, 28, t);
    if (!pile) return false;

    const reach = SNOW_LIMITS.gatherRadius;
    const d = Math.hypot(bot.pos.x - pile.x, bot.pos.z - pile.z);
    if (d <= reach) {
      return beginBotGatherAtPile(bot, bs, pile, t, targetId);
    }

    // Walk to a clear stand spot beside the pile via ambient sim's collect() hook
    if (hub.sim?.collect) {
      const ang = Math.atan2(bot.pos.z - pile.z, bot.pos.x - pile.x);
      const standR = pile.radius + 0.9;
      const sx = pile.x + Math.cos(ang) * standR;
      const sz = pile.z + Math.sin(ang) * standR;
      const started = hub.sim.collect(bot, sx, sz, (arrivedBot) => {
        if (closed) return;
        const curT = now();
        const curBs = botStates.get(arrivedBot.id);
        if (!curBs || !curBs.walkingToPile) return;
        const tgt = curBs.walkingToPile.targetId;
        curBs.walkingToPile = null;
        beginBotGatherAtPile(arrivedBot, curBs, pile, curT, tgt);
      });
      if (started) {
        bs.walkingToPile = { pid: pile.id, targetId, since: t };
        return true;
      }
    }
    return false;
  }

  // When a bot gets hit: NEVER instant return fire out of nowhere!
  // If it already holds a snowball it may schedule a calm human-paced throw; if empty it must walk to a pile and gather first.
  function onBotGotHit(bot, thrower, t) {
    if (pendingBotThrows.length >= MAX_PENDING_BOT_THROWS) return;
    if (isActorRiding(bot) || isHiddenEntity(bot) || !isSeasonActive(t)) return;
    const bs = ensureBotState(bot, t);
    if (!bs.optIn) return;
    if (t < bs.nextThrowAt && bs.snowballs > 0) return;

    if (bs.snowballs < 1) {
      if (rand() < botThrowBackP) {
        sendBotToGather(bot, bs, t, thrower.id);
      }
      return;
    }

    if (rand() >= botThrowBackP) return;
    bs.nextThrowAt = t + botThrowCooldownMs;
    if (bs.boutThrowsLeft <= 0) bs.boutThrowsLeft = Math.min(bs.snowballs, 2);
    const delay = botThrowDelayRange[0] + rand() * (botThrowDelayRange[1] - botThrowDelayRange[0]);
    pendingBotThrows.push({
      at: t + delay,
      botId: bot.id,
      targetId: thrower.id,
    });
  }

  function allRecipientsSeeTarget(recipients, target, t) {
    if (!recipients.length) return false;
    for (let i = 0; i < recipients.length; i++) {
      if (!isEntityVisibleTo(recipients[i], target, t, NEAR_RADIUS)) return false;
    }
    return true;
  }

  function fireBotThrow(job, t) {
    const bot = hub.bots.get(job.botId);
    const target = hub.entity(job.targetId);
    if (!bot || !target || bot === target) return false;
    if (isHiddenEntity(bot) || isHiddenEntity(target) || isActorRiding(bot) || !isSeasonActive(t)) return false;
    const bs = ensureBotState(bot, t);
    if (!bs.optIn || bs.snowballs < 1 || !isTargetOptedIn(target.id, t)) return false;
    if (hub.conns.has(target.id) && !isEntityVisibleTo(target, bot, t, SNOW_LIMITS.maxRange)) return false;
    const dist = Math.hypot(target.pos.x - bot.pos.x, target.pos.z - bot.pos.z);
    if (dist < 2.0 || dist > SNOW_LIMITS.maxRange - 2) return false;

    const wouldReceive = collectNearbyRecipients(bot.pos, [bot], t);
    if (!allRecipientsSeeTarget(wouldReceive, target, t)) return false;

    const o = computeThrowOrigin(bot.pos, bot.entry?.heading ?? 0);
    const scatter = bs.duel && bs.boutTargetId === target.id ? botDuelScatterM : botScatterM;
    const aim = [
      target.pos.x + (rand() - 0.5) * 2 * scatter,
      target.pos.y + 1.15,
      target.pos.z + (rand() - 0.5) * 2 * scatter,
    ];
    const spd = Math.max(
      SNOW_LIMITS.minSpeed + 2,
      Math.min(SNOW_LIMITS.maxSpeed - 2, 11 + rand() * 9 + dist * 0.2),
    );
    const v = solveBallisticThrow(o, aim, spd, SNOW_LIMITS.gravity);

    // Route through the EXACT SAME carry-checked validation & thrower-visible relay path as real players
    const th = submitThrow(bot, bs, { t: 'snow_throw', s: bs.lastSeq + 1, o, v }, t);
    if (!th) return false;

    if (bs.boutThrowsLeft > 0) bs.boutThrowsLeft--;
    if (bs.boutThrowsLeft <= 0 && t >= bs.duelUntil) {
      // Bot finishes its short bout and stops for a rest period
      bs.boutTargetId = null;
      bs.nextInitiateAt = t + botRestRange[0] + rand() * (botRestRange[1] - botRestRange[0]);
    }

    const horizSpd = Math.hypot(th.v[0], th.v[2]);
    if (horizSpd > 0.1 && pendingBotImpacts.length < MAX_PENDING_BOT_IMPACTS) {
      const aimHoriz = Math.hypot(aim[0] - th.o[0], aim[2] - th.o[2]);
      const flightS = Math.max(SNOW_LIMITS.minFlightS, Math.min(SNOW_LIMITS.maxFlightS, aimHoriz / horizSpd));
      const impactPt = evalSnowArc(th.o, th.v, flightS, SNOW_LIMITS.gravity);
      pendingBotImpacts.push({
        at: t + Math.round(flightS * 1000),
        botId: bot.id,
        targetId: target.id,
        s: th.s,
        p: impactPt,
      });
    }
    return true;
  }

  function resolveBotImpact(imp, t) {
    const bot = hub.bots.get(imp.botId);
    const bs = botStates.get(imp.botId);
    if (!bot || !bs) return;
    submitHit(bot, bs, { t: 'snow_hit', tid: imp.targetId, s: imp.s, p: imp.p }, t);
  }

  function stepBotGathersAndPlay(t) {
    if (!isSeasonActive(t) || hub.conns.size === 0) return;
    const minR = 3.5;
    const maxR = Math.min(28, SNOW_LIMITS.maxRange - 4);
    const minR2 = minR * minR;
    const maxR2 = maxR * maxR;

    for (const bot of hub.bots.values()) {
      if (isHiddenEntity(bot) || isActorRiding(bot)) continue;
      const bs = ensureBotState(bot, t);
      if (!bs.optIn) continue;

      // Expire stuck walk-to-pile attempts
      if (bs.walkingToPile && t - bs.walkingToPile.since > 20_000) {
        bs.walkingToPile = null;
      }

      // 1. Advance active bot gathering at a pile (1.5 s per snowball)
      if (bs.botGatherPlan) {
        const plan = bs.botGatherPlan;
        if (t >= plan.stepDoneAt) {
          const ok = submitGather(bot, bs, { t: 'snow_gather', op: 'done', pid: plan.pid }, t);
          if (!ok || bs.snowballs >= plan.want || bs.snowballs >= SNOW_LIMITS.maxCarry) {
            const tgt = plan.targetId;
            bs.botGatherPlan = null;
            if (bs.snowballs > 0) {
              bs.boutThrowsLeft = Math.min(bs.snowballs, 1 + Math.floor(rand() * 2));
              bs.boutTargetId = tgt;
              bs.nextThrowAt = t + botThrowDelayRange[0] + rand() * (botThrowDelayRange[1] - botThrowDelayRange[0]);
            }
          } else {
            const pile = piles.get(plan.pid);
            if (pile && submitGather(bot, bs, { t: 'snow_gather', op: 'start', pid: pile.id }, t)) {
              plan.stepDoneAt = t + Math.max(SNOW_LIMITS.minGatherMs + 100, botGatherMs);
            } else {
              bs.botGatherPlan = null;
            }
          }
        }
        continue;
      }

      if (bs.walkingToPile) continue;

      // 2. If in an active duel and out of snowballs, walk to a pile to restock (a duelist the simulation steers
      //    is sent there by its duel control: duelBotControl)
      if (t < bs.duelUntil && bs.snowballs < 1) {
        if (!bs.duel || !hub.sim?.engage) sendBotToGather(bot, bs, t, bs.boutTargetId);
        continue;
      }

      // 3. If holding snowballs with bout throws remaining (or in duel), throw at human pace
      if (bs.snowballs > 0 && (bs.boutThrowsLeft > 0 || t < bs.duelUntil) && t >= bs.nextThrowAt) {
        const wouldReceive = collectNearbyRecipients(bot.pos, [bot], t);
        if (!wouldReceive.length) continue;

        let pick = null;
        if (bs.boutTargetId != null) {
          const preferred = hub.entity(bs.boutTargetId);
          if (preferred && isTargetOptedIn(preferred.id, t) && !isHiddenEntity(preferred)) {
            const d2 = horizDistSq(bot.pos, preferred.pos);
            if (d2 >= minR2 && d2 <= maxR2 && allRecipientsSeeTarget(wouldReceive, preferred, t)) {
              if (!hub.conns.has(preferred.id) || isEntityVisibleTo(preferred, bot, t, maxR)) {
                pick = preferred;
              }
            }
          }
        }
        if (!pick && t >= bs.duelUntil) {
          const cands = [];
          for (const c of hub.conns.values()) {
            if (!isTargetOptedIn(c.id, t) || isHiddenEntity(c)) continue;
            // Nobody is pelted who has not joined in: a player becomes fair game by throwing (for a few minutes
            // after their last ball), and is left alone while in a duel with someone else.
            const cst = connStates.get(c.id);
            if (!cst || t >= (cst.engagedUntil || 0) || t < (cst.soloUntil || 0) || duelOf(c.id)) continue;
            const d2 = horizDistSq(bot.pos, c.pos);
            if (d2 < minR2 || d2 > maxR2) continue;
            if (!isEntityVisibleTo(c, bot, t, maxR)) continue;
            if (!allRecipientsSeeTarget(wouldReceive, c, t)) continue;
            cands.push(c);
          }
          if (cands.length === 0) {
            for (const ob of hub.bots.values()) {
              if (ob === bot || isHiddenEntity(ob)) continue;
              const obs = ensureBotState(ob, t);
              if (!obs.optIn) continue;
              const d2 = horizDistSq(bot.pos, ob.pos);
              if (d2 < minR2 || d2 > maxR2) continue;
              if (!allRecipientsSeeTarget(wouldReceive, ob, t)) continue;
              cands.push(ob);
            }
          }
          if (cands.length > 0) pick = cands[Math.floor(rand() * cands.length)];
        }
        if (pick) {
          bs.nextThrowAt = bs.duel
            ? t + botDuelThrowRange[0] + rand() * (botDuelThrowRange[1] - botDuelThrowRange[0])
            : t + botThrowCooldownMs + rand() * 2500;
          fireBotThrow({ botId: bot.id, targetId: pick.id }, t);
        }
        continue;
      }

      // 4. Periodically decide to walk to a nearby snow pile and gather for a short bout
      if (botInitiateP <= 0 || t < bs.nextInitiateAt) continue;
      bs.nextInitiateAt = t + botInitiateIntervalRange[0]
        + rand() * (botInitiateIntervalRange[1] - botInitiateIntervalRange[0]);
      if (rand() >= botInitiateP) continue;
      if (bs.snowballs < 1) {
        sendBotToGather(bot, bs, t, null);
      } else {
        bs.boutThrowsLeft = Math.min(bs.snowballs, 1 + Math.floor(rand() * 2));
        bs.nextThrowAt = t + botThrowDelayRange[0] + rand() * (botThrowDelayRange[1] - botThrowDelayRange[0]);
      }
    }
  }

  // Raw WS message interceptor: returns true if the frame was a snow message and handled here.
  function handleRawSnow(conn, data) {
    if (closed || conn.closing || conn.closed || conn.phase !== 'live') return false;
    const len = data.length ?? data.byteLength ?? 0;
    const str = data.toString('utf8');
    if (!str.includes('"snow_')) return false;
    let msg;
    try { msg = JSON.parse(str); } catch { return false; }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || !SNOW_TYPE_SET.has(msg.t)) return false;

    const t = now();
    if (!conn.buckets['*'].take(t)) return false;

    conn.lastMsgAt = t;
    conn.bytesIn += len;
    hub.stats.msgsIn++;
    hub.stats.bytesIn += len;

    if (len > 256) return true;

    switch (msg.t) {
      case 'snow_opt': onOpt(conn, msg, t); return true;
      case 'snow_gather': onGather(conn, msg, t); return true;
      case 'snow_duel': onDuel(conn, msg, t); return true;
      case 'snow_throw': onThrow(conn, msg, t); return true;
      case 'snow_hit': onHit(conn, msg, t); return true;
      default: return false;
    }
  }

  function onJoin(conn) {
    if (closed) return;
    const t = now();
    const st = makeConnState(conn, t);
    const orig = conn.onMsg;
    if (orig && conn.ws) {
      conn.ws.off('message', orig);
      const wrapped = (data, isBinary) => {
        if (!isBinary && handleRawSnow(conn, data)) return;
        orig(data, isBinary);
      };
      conn.onMsg = wrapped;
      conn.ws.on('message', wrapped);
    }
    conn.ws?.once?.('close', () => cleanupConn(conn));

    // An owner perk is judged on its row now (not on the last poll): a perk holder joins with a full carry.
    bindChat();
    const pid = accountPid(conn);
    st.perkPid = pid;
    if (pid) {
      const ps = ensurePerkStore();
      let has = false;
      if (ps) {
        try { has = ps.hasPerk(pid) === true; } catch (e) { has = perkPids.has(pid); log('snow_perk_err', { where: 'join', err: String(e?.message || e).slice(0, 160) }); }
      }
      if (has) perkPids.add(pid); else perkPids.delete(pid);
      if (has) { st.infiniteSnow = true; st.snowballs = SNOW_LIMITS.maxCarry; }
    }

    // Include only currently depleted piles so join frames stay compact; record initial stock view
    const depleted = [];
    for (const pile of piles.values()) {
      syncPileRegrow(pile, t, false);
      st.knownPiles.set(pile.id, pile.stock);
      if (pile.stock < pile.maxStock) depleted.push([pile.id, pile.stock]);
    }
    hub.send(conn, {
      t: 'snow_cfg',
      on: true,
      opt: st.optIn,
      carry: st.snowballs,
      maxCarry: SNOW_LIMITS.maxCarry,
      piles: depleted,
      lateS: SNOW_LIMITS.maxHitLateS, // a hit claim may name its ball's flight time (`f`); see submitHit
      ...(st.infiniteSnow ? { inf: true } : {}),
    });
  }

  function onTick(t) {
    if (closed) return;

    // Owner perks: the granted list every perkPollMs; each connection's account checked every tick (sign-in / out)
    bindChat();
    if (t - perkPolledAt >= perkPollMs || t < perkPolledAt) refreshPerks(t);

    // Regrow depleted snow piles
    for (const pile of piles.values()) {
      if (pile.stock < pile.maxStock && t >= pile.nextRegrowAt) {
        syncPileRegrow(pile, t, true);
      }
    }

    // Expire old pending & finished duels
    for (const [k, d] of pendingDuels) {
      if (t - d.at > SNOW_LIMITS.duelPendingTtlMs) pendingDuels.delete(k);
    }
    for (const d of [...activeDuels.values()]) {
      const gone = [d.a, d.b].find((id) => { const e = hub.entity(id); return !e || isHiddenEntity(e); });
      if (gone !== undefined) finishDuel(d, 'left', gone);
      else if (!isSeasonActive(t)) finishDuel(d, 'off');
      else if (t >= d.endsAt) finishDuel(d, 'time');
    }

    const pileSyncR2 = SNOW_LIMITS.relayRadius * SNOW_LIMITS.relayRadius;
    for (const [id, st] of connStates) {
      const c = st.conn;
      if (!c || c.closing || c.closed || hub.conns.get(id) !== c) {
        connStates.delete(id);
        clearPendingBotForTarget(id);
        endDuelsForActor(id);
        continue;
      }
      syncPerk(st);
      if (c.ready && c.pos) {
        // (a hidden player's positions are not kept: a late claim must not reach back into that time;
        // nor a player's who has sent nothing for a while: a claim made then is refused, so one made later for
        // that time is too)
        if (isHiddenEntity(c) || t - c.lastMsgAt > SNOW_LIMITS.targetStaleMs) st.posHist.length = 0;
        else { pushPosSample(st.posHist, c.pos.x, c.pos.y, c.pos.z, t); prunePosHist(st.posHist, t); }
        // Reconcile any nearby snow pile whose stock changed while this player was out of relay range or backpressured
        if (!isHiddenEntity(c) && c.ws?.readyState === WS_OPEN) {
          for (const pile of piles.values()) {
            const dx = c.pos.x - pile.x;
            const dz = c.pos.z - pile.z;
            if (dx * dx + dz * dz <= pileSyncR2 && st.knownPiles.get(pile.id) !== pile.stock) {
              sendPileStockToConn(c, st, pile, true);
            }
          }
        }
      }
      if (st.gather) {
        const moved = c.pos
          ? Math.hypot(c.pos.x - st.gather.startPos.x, c.pos.z - st.gather.startPos.z)
          : Infinity;
        if (t - st.gather.startedAt > SNOW_LIMITS.gatherTimeoutMs || moved > SNOW_LIMITS.gatherMaxDriftM) {
          st.gather = null;
        }
      }
      if (st.throws.size > 0) {
        for (const [seq, th] of st.throws) {
          if (t - th.t0 > SNOW_LIMITS.throwTtlMs || th.used) st.throws.delete(seq);
        }
      }
    }
    for (const [id, bot] of hub.bots) {
      if (isHiddenEntity(bot)) { const hid = botStates.get(id); if (hid) hid.posHist.length = 0; continue; }
      const bs = ensureBotState(bot, t);
      pushPosSample(bs.posHist, bot.pos.x, bot.pos.y, bot.pos.z, t);
      prunePosHist(bs.posHist, t);
      if (bs.throws.size > 0) {
        for (const [seq, th] of bs.throws) {
          if (t - th.t0 > SNOW_LIMITS.throwTtlMs || th.used) bs.throws.delete(seq);
        }
      }
    }
    for (const id of botStates.keys()) {
      if (!hub.bots.has(id)) {
        botStates.delete(id);
        clearPendingBotByBot(id);
      }
    }
    for (let i = pendingBotThrows.length - 1; i >= 0; i--) {
      if (t >= pendingBotThrows[i].at) {
        const job = pendingBotThrows.splice(i, 1)[0];
        fireBotThrow(job, t);
      }
    }
    stepBotGathersAndPlay(t);
    for (let i = pendingBotImpacts.length - 1; i >= 0; i--) {
      if (t >= pendingBotImpacts[i].at) {
        const imp = pendingBotImpacts.splice(i, 1)[0];
        resolveBotImpact(imp, t);
      }
    }
  }

  const unJoin = hub.onJoin(onJoin);
  const unTick = hub.onTick(onTick);

  const api = {
    stats,
    /** Owner perk: does this account pid hold infinite snow (the last poll's list)? Read-only (server/stats/funnel.js). */
    hasPerk(pid) { return typeof pid === 'string' && perkPids.has(pid); },
    getCarry(actorId) {
      const st = connStates.get(actorId) || botStates.get(actorId);
      return st ? st.snowballs : 0;
    },
    getPile(pid) {
      const p = piles.get(pid);
      if (!p) return null;
      syncPileRegrow(p, now(), false);
      return { id: p.id, stock: p.stock, maxStock: p.maxStock };
    },
    isSeasonActive,
    /** Owner perk: does this real connection hold infinite snow now? */
    isInfinite(actorId) {
      const st = connStates.get(actorId);
      return !!st && st.infiniteSnow === true;
    },
    initPerks,
    /**
     * An account was deleted: its snow_perks rows go, and a connection still holding its perk loses it (and its carry).
     * -> true when a row was removed
     */
    forget(pid) {
      if (closed || !validPerkPid(pid)) return false;
      let removed = 0;
      const ps = ensurePerkStore();
      if (ps) {
        try { removed = ps.forget(pid); } catch (e) { log('snow_perk_err', { where: 'forget', err: String(e?.message || e).slice(0, 160) }); }
      }
      perkPids.delete(pid);
      for (const st of connStates.values()) {
        if (!st.infiniteSnow || st.perkPid !== pid) continue;
        st.perkPid = null; // judged as a sign-out: the deleted account's full carry is not kept
        syncPerk(st);
      }
      return removed > 0;
    },
    /**
     * SNOW GOLEM (server/golem): use this player's in-flight throw `seq` for a hit on the Golem. The same gates as a
     * snow_hit (not hidden, snowball fights on, the hit-claim bucket) and the same once-only use: the throw is marked
     * used and removed whether or not the Golem accepts the hit. -> the throw { s, t0, epoch, o, v } | null
     * (`out.code`, when given: 'hidden' | 'opt_out' | 'rate' | 'no_throw').
     */
    consumeThrowForGolem(connId, seq, t = now(), out = null) {
      const why = (code) => { if (out && typeof out === 'object') out.code = code; return null; };
      if (closed) return why('no_throw');
      const conn = hub.conns.get(connId);
      const st = conn ? connStates.get(connId) : null;
      if (!conn || !st || isHiddenEntity(conn)) return why('hidden');
      if (st.optIn !== true) return why('opt_out');
      if (!st.hitBucket.take(t)) { hub.stats.rateDrops++; return why('rate'); }
      const th = Number.isInteger(seq) ? st.throws.get(seq) : null;
      if (!th || th.used) return why('no_throw');
      th.used = true;
      st.throws.delete(seq);
      return { s: th.s, t0: th.t0, epoch: th.epoch, o: [...th.o], v: [...th.v] };
    },
    startDuel,
    endDuel,
    canDuel: (a, b) => canDuel(a, b),
    activeDuel(actorId) {
      const d = duelOf(actorId);
      return d ? { a: d.a, b: d.b, hitsA: d.hitsA, hitsB: d.hitsB, firstTo: d.firstTo, startsAt: d.startsAt, endsAt: d.endsAt } : null;
    },
    isEngaged(actorId) {
      const st = connStates.get(actorId);
      return !!st && now() < (st.engagedUntil || 0);
    },
    getOptIn(actorId) {
      return isTargetOptedIn(actorId, now());
    },
    isOptedIn(actorId) {
      return isTargetOptedIn(actorId, now());
    },
    close() {
      if (closed) return;
      closed = true;
      unJoin?.();
      unTick?.();
      try { unChat?.(); } catch { /* ignore */ }
      unChat = null;
      chatBound = null;
      perkPids.clear();
      connStates.clear();
      botStates.clear();
      pendingBotThrows.length = 0;
      pendingBotImpacts.length = 0;
      pendingDuels.clear();
      activeDuels.clear();
      if (hub.snow === api) hub.snow = null;
    },
  };
  if (!hub.snow) hub.snow = api;
  // eager: the table is there from the start when YEAR already is (server/index.js calls initPerks after YEAR boots)
  bindChat();
  ensurePerkStore();
  return api;
}
